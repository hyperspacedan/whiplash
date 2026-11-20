import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { centre, dragToCanvas } from "./helpers";

const fixture = (n: string) => path.join(__dirname, "fixtures", n);
const nodes = (page: Page) => page.getByTestId("node");

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".react-flow")).toBeVisible();
});

async function connectGatewayToPostgres(page: Page) {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "apiGateway", { x: c.x, y: c.y - 140 });
  await dragToCanvas(page, "postgres", { x: c.x, y: c.y + 120 });
  const gw = page.locator("[data-testid=node][data-kind=apiGateway]");
  const pg = page.locator("[data-testid=node][data-kind=postgres]");
  await gw.hover();
  const from = await centre(gw.locator(".react-flow__handle-bottom"));
  const to = await centre(pg.locator(".react-flow__handle-top"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByTestId("edge")).toHaveCount(1);
  return { gw, pg };
}

test("full flow: build, export, verify JSON", async ({ page }) => {
  const { pg } = await connectGatewayToPostgres(page);
  await pg.getByTestId("node-label").dblclick();
  await pg.locator("input.nodrag").fill("orders-db");
  await pg.locator("input.nodrag").press("Enter");
  await pg.getByTestId("node-label").click();
  await page.getByTestId("inspector-rps").fill("800");
  await page.getByTestId("inspector-rps").blur();
  await expect(pg.getByTestId("node-load")).toContainText("800");

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("topbar-export").click()]);
  expect(download.suggestedFilename()).toMatch(/^whiplash-\d{8}-\d{4}\.json$/);
  const raw = readFileSync((await download.path())!, "utf8");
  const t = JSON.parse(raw);
  expect(t.version).toBe(1);
  expect(t.nodes).toHaveLength(2);
  const db = t.nodes.find((n: { kind: string }) => n.kind === "postgres");
  const gw = t.nodes.find((n: { kind: string }) => n.kind === "apiGateway");
  expect(db).toMatchObject({ kind: "postgres", role: "database", label: "orders-db", rps: 800, replicas: 1 });
  expect(t.edges).toHaveLength(1);
  expect(t.edges[0]).toMatchObject({ kind: "traffic", source: gw.id, target: db.id });
  for (const k of ["selected", "measured", "dragging"]) expect(raw).not.toContain(`"${k}"`);
});

test("import replaces the board", async ({ page }) => {
  await connectGatewayToPostgres(page);
  await page.getByTestId("topbar-import-input").setInputFiles(fixture("gateway-postgres.json"));
  await expect(page.getByTestId("toast")).toHaveText("Imported 2 components");
  await expect(nodes(page)).toHaveCount(2);
  await expect(nodes(page).filter({ hasText: "edge-gateway" })).toBeVisible();
  await expect(nodes(page).filter({ hasText: "main-db" })).toBeVisible();
  await expect(page.getByTestId("edge")).toHaveCount(1);
});

test("invalid import is rejected", async ({ page }) => {
  await connectGatewayToPostgres(page);
  await page.getByTestId("topbar-import-input").setInputFiles(fixture("invalid-dangling-edge.json"));
  const toast = page.getByTestId("toast");
  await expect(toast).toContainText("Import failed");
  await expect(toast).toContainText("edges.0.target");
  await expect(nodes(page)).toHaveCount(2);
  await expect(page.getByTestId("edge")).toHaveCount(1);
});

test("undo / redo via keyboard and buttons", async ({ page }) => {
  await expect(page.getByTestId("topbar-undo")).toBeDisabled();
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "redis", c);
  await expect(nodes(page)).toHaveCount(1);
  await expect(page.getByTestId("topbar-undo")).toBeEnabled();
  await page.keyboard.press("Control+z");
  await expect(nodes(page)).toHaveCount(0);
  await expect(page.getByTestId("topbar-redo")).toBeEnabled();
  await page.keyboard.press("Control+Shift+z");
  await expect(nodes(page)).toHaveCount(1);
  await page.getByTestId("topbar-undo").click();
  await expect(nodes(page)).toHaveCount(0);
  await page.getByTestId("topbar-redo").click();
  await expect(nodes(page)).toHaveCount(1);

  // A 150px drag undoes in one step (wait out the 500ms capture window first).
  await page.waitForTimeout(600);
  const start = (await nodes(page).boundingBox())!;
  const p = await centre(page.getByTestId("node-label"));
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 75, p.y + 40, { steps: 8 });
  await page.mouse.move(p.x + 150, p.y + 80, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await nodes(page).boundingBox())!.x).toBeGreaterThan(start.x + 100);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => Math.abs((await nodes(page).boundingBox())!.x - start.x)).toBeLessThan(2);
  await expect(nodes(page)).toHaveCount(1);
});

test("shortcuts are ignored while typing in an input", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "redis", c);
  await nodes(page).getByTestId("node-label").click();
  await page.getByTestId("inspector-label").fill("typing");
  await page.keyboard.press("Control+z");
  await expect(nodes(page)).toHaveCount(1);
});

test("group resize persists through undo/redo", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "group", c);
  const group = page.locator("[data-testid=node][data-kind=group]");
  await group.getByTestId("node-label").click();
  // Yjs UndoManager merges edits within captureTimeout (500ms); keep creation and resize separate steps.
  await page.waitForTimeout(600);
  const w0 = (await group.boundingBox())!.width;
  const handle = page.locator(".react-flow__resize-control.handle.bottom.right");
  const h = await centre(handle);
  await page.mouse.move(h.x, h.y);
  await page.mouse.down();
  await page.mouse.move(h.x + 60, h.y + 40, { steps: 6 });
  await page.mouse.move(h.x + 120, h.y + 80, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await group.boundingBox())!.width).toBeGreaterThan(w0 + 80);
  const w1 = (await group.boundingBox())!.width;
  await page.keyboard.press("Control+z");
  await expect.poll(async () => Math.abs((await group.boundingBox())!.width - w0)).toBeLessThan(2);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(async () => Math.abs((await group.boundingBox())!.width - w1)).toBeLessThan(2);
});
