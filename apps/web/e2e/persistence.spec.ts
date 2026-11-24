import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { centre, dragToCanvas, newBoard, openRoom } from "./helpers";
import { startPersistServer, type PersistServer } from "./persist-server";

/*
 * Design §3.8 E2E 1–2: boards survive a ws-server restart, and an edit made while the server is
 * down merges on reconnect. Each test starts and stops its own ws-server on 1335 (served by the
 * 3101 web app), so the tests run serially and always stop it, pass or fail.
 */

test.describe.configure({ mode: "serial" });
test.use({ baseURL: "http://localhost:3101" });

const nodes = (page: Page) => page.getByTestId("node");
const nodeOf = (page: Page, kind: string) => page.locator(`[data-testid=node][data-kind="${kind}"]`);
const connection = (page: Page) => page.getByTestId("topbar-connection");
const roomOf = (page: Page) => new URL(page.url()).pathname.split("/").pop()!;
const savedLines = (out: string, room: string) =>
  out.split("\n").filter((line) => line.includes(`saved room ${room} (`)).length;

let dataDir: string;
let server: PersistServer | null = null;

async function start() {
  server = await startPersistServer({ dataDir });
  return server;
}

async function stop() {
  const out = await server!.stop("SIGTERM");
  server = null;
  return out;
}

test.beforeAll(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "whiplash-persist-e2e-"));
});

test.afterEach(async () => {
  // A failed test must not leave a server holding port 1335 or the PGlite lock.
  await server?.stop();
  server = null;
});

test.afterAll(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

/** A gateway connected to a Postgres renamed `orders-db`, as in phase-1a's full flow. */
async function buildBoard(page: Page) {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "apiGateway", { x: c.x, y: c.y - 140 });
  await dragToCanvas(page, "postgres", { x: c.x, y: c.y + 120 });
  const gw = nodeOf(page, "apiGateway");
  const pg = nodeOf(page, "postgres");
  await pg.getByTestId("node-label").dblclick();
  await pg.locator("input.nodrag").fill("orders-db");
  await pg.locator("input.nodrag").press("Enter");
  await expect(pg.getByTestId("node-label")).toHaveText("orders-db");
  await gw.hover();
  const from = await centre(gw.locator(".react-flow__handle-bottom"));
  const to = await centre(pg.locator(".react-flow__handle-top"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByTestId("edge")).toHaveCount(1);
}

async function exportJson(page: Page): Promise<unknown> {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("topbar-export").click()]);
  return JSON.parse(fs.readFileSync((await download.path())!, "utf8"));
}

/** Every critique card (open and closed sections), as fingerprint/status/title, in a stable order. */
async function critiqueCards(page: Page) {
  const cards = await page.getByTestId("issue-card").evaluateAll((els) =>
    els.map((el) => ({
      fingerprint: el.getAttribute("data-fingerprint"),
      status: el.getAttribute("data-status"),
      title: el.querySelector("h3")?.textContent ?? "",
    })),
  );
  return cards.sort((a, b) => (a.fingerprint ?? "").localeCompare(b.fingerprint ?? ""));
}

/**
 * Wait until the debounced save has caught up with every edit: a save logged after `since`
 * stdout characters, and then no further save for a while (500 ms debounce, so 1.5 s is quiet).
 */
async function waitForSettledSave(srv: PersistServer, room: string, since: number) {
  await srv.waitForLog(new RegExp(`saved room ${room} \\(\\d+ bytes\\)`));
  await expect
    .poll(() => savedLines(srv.output().slice(since), room), { timeout: 10_000 })
    .toBeGreaterThan(0);
  let count = savedLines(srv.output(), room);
  for (let quietSince = Date.now(); Date.now() - quietSince < 1500; ) {
    await new Promise((r) => setTimeout(r, 100));
    const now = savedLines(srv.output(), room);
    if (now !== count) {
      count = now;
      quietSince = Date.now();
    }
  }
}

test("a board survives a ws-server restart", async ({ browser }) => {
  const srv = await start();
  // Its own context, closed before the stop: no client may hold the doc across the restart, or
  // its reconnect would re-seed the new server and the check would pass without persistence.
  const context = await browser.newContext();
  const page = await context.newPage();
  await newBoard(page);
  await expect(connection(page)).toHaveAttribute("data-status", "connected");
  const room = roomOf(page);

  await buildBoard(page);
  const beforeCritique = srv.output().length;
  await page.getByTestId("run-critique").click();
  await expect(page.getByTestId("toast")).toHaveText(/^Reviewed by mock/);
  await expect(page.getByTestId("issue-card").first()).toBeVisible();

  await waitForSettledSave(srv, room, beforeCritique);
  const topology = await exportJson(page);
  const cards = await critiqueCards(page);
  expect(cards.length).toBeGreaterThan(0);
  await context.close();

  const out = await stop();
  // The debounced save had persisted everything, so the shutdown flush had nothing to write.
  expect(out).toContain("flushed 0, missed 0");

  await start();
  const fresh = await openRoom(browser, room);
  try {
    await expect(nodes(fresh.page)).toHaveCount(2);
    await expect.poll(() => critiqueCards(fresh.page)).toEqual(cards);
    expect(await exportJson(fresh.page)).toEqual(topology);
  } finally {
    await fresh.context.close();
  }
});

test("an edit made while the server is down merges on reconnect", async ({ page, browser }) => {
  const srv = await start();
  await newBoard(page);
  await expect(connection(page)).toHaveAttribute("data-status", "connected");
  const room = roomOf(page);
  const since = srv.output().length;
  await buildBoard(page);
  await waitForSettledSave(srv, room, since);

  await stop();
  await expect(connection(page)).not.toHaveAttribute("data-status", "connected");

  // Rename the gateway through the inspector while offline.
  await nodeOf(page, "apiGateway").getByTestId("node-label").click();
  await page.getByTestId("inspector-label").fill("edge-gw");
  await page.getByTestId("inspector-label").press("Enter");
  await expect(nodeOf(page, "apiGateway").getByTestId("node-label")).toHaveText("edge-gw");

  await start();
  await expect(connection(page)).toHaveAttribute("data-status", "connected", { timeout: 15_000 });

  const fresh = await openRoom(browser, room);
  try {
    await expect(nodeOf(fresh.page, "apiGateway").getByTestId("node-label")).toHaveText("edge-gw");
    await expect(nodeOf(fresh.page, "postgres").getByTestId("node-label")).toHaveText("orders-db");
    // Merged, not duplicated: the reconnecting client and the stored snapshot share one history.
    for (const p of [page, fresh.page]) {
      await expect(nodes(p)).toHaveCount(2);
      await expect(p.getByTestId("edge")).toHaveCount(1);
    }
  } finally {
    await fresh.context.close();
  }
});
