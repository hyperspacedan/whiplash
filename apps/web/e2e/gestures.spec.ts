import { expect, test, type Locator, type Page } from "@playwright/test";
import { centre, dragToCanvas, newBoard } from "./helpers";

const nodes = (page: Page) => page.getByTestId("node");
const box = async (l: Locator) => (await l.boundingBox())!;

test.beforeEach(async ({ page }) => {
  await newBoard(page);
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

async function dragBy(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 6 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await page.mouse.up();
}

test("deleting a group keeps its children in place; one undo restores the group and parenting", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "group", c);
  const group = page.locator("[data-testid=node][data-kind=group]");
  await expect(group).toBeVisible();
  const gb = await box(group);
  await dragToCanvas(page, "redis", { x: gb.x + gb.width / 2, y: gb.y + gb.height / 2 + 20 });
  const redis = page.locator("[data-testid=node][data-kind=redis]");
  await expect(redis).toBeVisible();
  const before = await box(redis);

  await group.getByTestId("node-label").click();
  await page.keyboard.press("Delete");
  await expect(group).toHaveCount(0);
  await expect(redis).toHaveCount(1);
  const after = await box(redis);
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(3);
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(3);

  await page.keyboard.press("Control+z");
  await expect(group).toHaveCount(1);
  await expect(redis).toHaveCount(1);
  // Re-parented: moving the group moves the child by the same amount.
  const g0 = (await box(group)).x;
  const r0 = (await box(redis)).x;
  await dragBy(page, await centre(group.getByTestId("node-label")), 100, 0);
  await expect.poll(async () => (await box(group)).x - g0).toBeGreaterThan(80);
  expect(Math.abs((await box(redis)).x - r0 - ((await box(group)).x - g0))).toBeLessThan(5);
});

test("deleting a connected node undoes in one step (node and edge)", async ({ page }) => {
  const { gw } = await connectGatewayToPostgres(page);
  await gw.getByTestId("node-label").click();
  await page.keyboard.press("Delete");
  await expect(gw).toHaveCount(0);
  await expect(page.getByTestId("edge")).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(nodes(page)).toHaveCount(2);
  await expect(page.getByTestId("edge")).toHaveCount(1);
});

test("a drag with a long pause undoes in one step", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "redis", c);
  const start = await box(nodes(page));
  const p = await centre(page.getByTestId("node-label"));
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 75, p.y + 40, { steps: 8 });
  await page.waitForTimeout(1000);
  await page.mouse.move(p.x + 150, p.y + 80, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await box(nodes(page))).x).toBeGreaterThan(start.x + 100);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => Math.abs((await box(nodes(page))).x - start.x)).toBeLessThan(2);
});

test("re-committing the same label (modulo whitespace) adds no undo step", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "redis", c);
  const label = nodes(page).getByTestId("node-label");
  const original = await label.textContent();
  await label.click();
  await page.getByTestId("inspector-label").fill("cache-1");
  await page.getByTestId("inspector-label").press("Enter");
  await expect(label).toHaveText("cache-1");
  await page.getByTestId("inspector-label").fill(" cache-1 ");
  await page.getByTestId("inspector-label").press("Enter");
  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
  await page.keyboard.press("Control+z");
  await expect(label).toHaveText(original!);
});

test("re-committing the same edge label (modulo whitespace) adds no undo step", async ({ page }) => {
  await connectGatewayToPostgres(page);
  const edge = page.getByTestId("edge");
  await edge.locator("path.wl-edge-path").click({ force: true });
  await page.getByTestId("edge-inspector-label").fill("async");
  await page.getByTestId("edge-inspector-label").press("Enter");
  await expect(page.getByTestId("edge-label")).toHaveText("async");
  await page.getByTestId("edge-inspector-label").fill(" async ");
  await page.getByTestId("edge-inspector-label").press("Enter");
  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("edge-label")).toHaveCount(0);
});
