import { expect, test, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { parseTopology } from "../src/domain/topology";
import { centre, dragToCanvas } from "./helpers";

const nodesOf = (page: Page, kind: string) => page.locator(`[data-testid=node][data-kind="${kind}"]`);
const avatars = (page: Page) => page.locator('[data-testid^="presence-avatar-"]');
const cursors = (page: Page) => page.locator('[data-testid^="remote-cursor-"]');
const newRoom = () => `e2e-${Math.random().toString(36).slice(2, 10)}`;

async function openRoom(browser: Browser, room: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`/?room=${room}`);
  await expect(page.locator(".react-flow")).toBeVisible();
  await expect(page.getByTestId("topbar-connection")).toHaveAttribute("data-status", "connected");
  await expect(page.getByTestId("presence-self")).toBeVisible();
  return { context, page };
}

async function twoClients(browser: Browser) {
  const room = newRoom();
  const a = await openRoom(browser, room);
  const b = await openRoom(browser, room);
  return { a: a.page, b: b.page, close: () => Promise.all([a.context.close(), b.context.close()]) };
}

async function selfName(page: Page): Promise<string> {
  const title = (await page.getByTestId("presence-self").getAttribute("title")) ?? "";
  return title.replace(/ \(you\).*$/, "");
}

async function dragNode(page: Page, kind: string, dx: number, dy: number) {
  const from = await centre(nodesOf(page, kind).getByTestId("node-subtitle"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 3, from.y + dy / 3, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
  await page.mouse.up();
}

/** Downloads the export and returns its parsed, schema-valid topology with nodes and edges sorted by id. */
async function exportTopology(page: Page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("topbar-export").click()]);
  const parsed = parseTopology(JSON.parse(readFileSync((await download.path())!, "utf8")));
  if (!parsed.ok) throw new Error(`export is not a valid topology: ${parsed.error}`);
  const t = parsed.topology;
  const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((x, y) => x.id.localeCompare(y.id));
  return { ...t, nodes: byId(t.nodes), edges: byId(t.edges) };
}

test("a node added, moved and renamed in one client shows in the other", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    const c = await centre(a.locator(".react-flow"));
    await dragToCanvas(a, "apiGateway", { x: c.x - 100, y: c.y });
    await expect(nodesOf(a, "apiGateway")).toHaveCount(1);
    await expect(nodesOf(b, "apiGateway")).toHaveCount(1);

    const bBefore = (await nodesOf(b, "apiGateway").boundingBox())!;
    await dragNode(a, "apiGateway", 150, 100);
    await expect
      .poll(async () => {
        const box = (await nodesOf(b, "apiGateway").boundingBox())!;
        return Math.hypot(box.x - bBefore.x, box.y - bBefore.y);
      })
      .toBeGreaterThan(50);

    await nodesOf(b, "apiGateway").getByTestId("node-subtitle").click();
    await b.getByTestId("inspector-label").fill("edge-gw");
    await b.getByTestId("inspector-label").press("Enter");
    await expect(nodesOf(a, "apiGateway").getByTestId("node-label")).toHaveText("edge-gw");
  } finally {
    await close();
  }
});

test("concurrent edits of different fields of one node both survive", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    await dragToCanvas(a, "postgres", await centre(a.locator(".react-flow")));
    await expect(nodesOf(b, "postgres")).toHaveCount(1);
    for (const p of [a, b]) {
      await nodesOf(p, "postgres").getByTestId("node-subtitle").click();
      await expect(p.getByTestId("inspector-label")).toBeVisible();
    }

    await Promise.all([
      (async () => {
        await a.getByTestId("inspector-label").fill("orders-db");
        await a.getByTestId("inspector-label").press("Enter");
      })(),
      (async () => {
        await b.getByTestId("inspector-rps").fill("750");
        await b.getByTestId("inspector-rps").press("Enter");
      })(),
    ]);

    for (const p of [a, b]) {
      await expect(nodesOf(p, "postgres").getByTestId("node-label")).toHaveText("orders-db");
      await expect(nodesOf(p, "postgres").getByTestId("node-load")).toContainText("750");
      await expect(p.getByTestId("inspector-label")).toHaveValue("orders-db");
      await expect(p.getByTestId("inspector-rps")).toHaveValue("750");
    }
  } finally {
    await close();
  }
});

test("each client sees the other's cursor and name, and both presence stacks show two people", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    // Each stack: the self avatar plus one peer avatar.
    for (const p of [a, b]) {
      await expect(p.getByTestId("presence-self")).toHaveCount(1);
      await expect(avatars(p)).toHaveCount(1);
    }
    const aName = await selfName(a);
    const bName = await selfName(b);

    const hover = async (p: Page, dx: number) => {
      const c = await centre(p.locator(".react-flow__pane"));
      await p.mouse.move(c.x - 120 + dx, c.y - 80, { steps: 3 });
      await p.mouse.move(c.x - 100 + dx, c.y - 60, { steps: 3 });
    };
    await hover(a, 0);
    await expect(cursors(b)).toHaveCount(1);
    await expect(cursors(b).first()).toContainText(aName);
    await hover(b, 60);
    await expect(cursors(a)).toHaveCount(1);
    await expect(cursors(a).first()).toContainText(bName);
  } finally {
    await close();
  }
});

test("an edge connected in one client appears in the other with the same kind, and exports match", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    const c = await centre(a.locator(".react-flow"));
    await dragToCanvas(a, "apiGateway", { x: c.x, y: c.y - 140 });
    await dragToCanvas(a, "postgres", { x: c.x, y: c.y + 120 });
    const gw = nodesOf(a, "apiGateway");
    const pg = nodesOf(a, "postgres");
    await gw.hover();
    const from = await centre(gw.locator(".react-flow__handle-bottom"));
    const to = await centre(pg.locator(".react-flow__handle-top"));
    await a.mouse.move(from.x, from.y);
    await a.mouse.down();
    await a.mouse.move(to.x, to.y, { steps: 12 });
    await a.mouse.up();

    await expect(a.locator("[data-testid=edge][data-edge-kind=traffic]")).toHaveCount(1);
    await expect(b.locator("[data-testid=edge][data-edge-kind=traffic]")).toHaveCount(1);

    // B switches the kind; A follows.
    await b.locator("[data-testid=edge] path.wl-edge-path").click({ force: true });
    await b.getByTestId("edge-inspector-kind").selectOption({ label: "Replication" });
    await expect(a.locator("[data-testid=edge][data-edge-kind=replication]")).toHaveCount(1);

    const exportA = await exportTopology(a);
    const exportB = await exportTopology(b);
    expect(exportA.nodes).toHaveLength(2);
    expect(exportA.edges).toHaveLength(1);
    expect(exportA.edges[0].kind).toBe("replication");
    expect(exportA).toEqual(exportB);
  } finally {
    await close();
  }
});
