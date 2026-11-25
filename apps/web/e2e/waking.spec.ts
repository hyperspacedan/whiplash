import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { centre, dragToCanvas, newRoom, openBoard } from "./helpers";
import { startPersistServer, type PersistServer } from "./persist-server";

/*
 * Design §6: with WS_SERVER_SLEEPS on (the 3103 web app), a board opened while the ws-server is
 * still asleep shows the waking state, stays editable, and syncs once the server comes up; the
 * landing page pre-warms the server. The spec starts its own ws-server on 1337, late.
 */

test.describe.configure({ mode: "serial" });
test.use({ baseURL: "http://localhost:3103" });

const WAKING_WS_PORT = 1337;
const HEALTH_URL = `http://localhost:${WAKING_WS_PORT}/health`;

const nodes = (page: Page) => page.getByTestId("node");
const pillLabel = (page: Page) => page.getByTestId("topbar-connection-label");
const banner = (page: Page) => page.getByTestId("waking-banner");

let dataDir: string;
let server: PersistServer | null = null;

test.beforeAll(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "whiplash-waking-e2e-"));
});

test.afterEach(async () => {
  // A failed test must not leave a server holding port 1337.
  await server?.stop();
  server = null;
});

test.afterAll(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("the landing page sends one pre-warm GET to the ws-server's /health", async ({ page }) => {
  const health: string[] = [];
  page.on("request", (r) => {
    if (r.url() === HEALTH_URL) health.push(r.method());
  });
  const prewarm = page.waitForRequest(HEALTH_URL);
  await page.goto("/");
  expect((await prewarm).method()).toBe("GET");
  // Give a duplicate (e.g. a re-run effect) the chance to show up.
  await page.waitForTimeout(500);
  expect(health).toEqual(["GET"]);
});

test("a board opened while the server sleeps shows waking, then syncs once it is up", async ({ page, browser }) => {
  const room = newRoom();
  const opened = Date.now();
  await openBoard(page, room);
  await expect(page.locator(".react-flow")).toBeVisible();
  await expect(pillLabel(page)).toHaveText("Waking the server…");
  await expect(banner(page)).toHaveText("Waking the server — this can take up to a minute");

  // The board stays editable while waking.
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "postgres", { x: c.x, y: c.y });
  await expect(nodes(page)).toHaveCount(1);
  await expect(pillLabel(page)).toHaveText("Waking the server…");

  // The server wakes about 3 s after the page opened.
  await page.waitForTimeout(Math.max(0, 3_000 - (Date.now() - opened)));
  server = await startPersistServer({ dataDir, port: WAKING_WS_PORT });

  await expect(pillLabel(page)).toHaveText("Live", { timeout: 15_000 });
  await expect(banner(page)).toHaveCount(0);

  // The edit made while waking reached the server.
  const other = await browser.newContext();
  try {
    const second = await other.newPage();
    await openBoard(second, room);
    await expect(pillLabel(second)).toHaveText("Live");
    await expect(nodes(second)).toHaveCount(1);
  } finally {
    await other.close();
  }
});
