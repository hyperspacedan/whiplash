import { expect, test, type Locator, type Page } from "@playwright/test";

async function centre(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no bounding box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Pointer-drag a palette item onto the canvas at (x, y) — mirrors a real user drag. */
async function dragToCanvas(page: Page, kind: string, to: { x: number; y: number }) {
  const item = page.getByTestId(`palette-item-${kind}`);
  await item.scrollIntoViewIfNeeded();
  const from = await centre(item);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 5, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".react-flow")).toBeVisible();
});

test("drag postgres from palette creates a node", async ({ page }) => {
  await dragToCanvas(page, "postgres", await centre(page.locator(".react-flow")));
  const node = page.locator('[data-testid=node][data-kind=postgres]');
  await expect(node).toHaveCount(1);
  await expect(node).toBeVisible();
  await expect(node.getByTestId("node-label")).toHaveText("PostgreSQL");
});

test("dropping outside the canvas or on its panels creates nothing", async ({ page }) => {
  await dragToCanvas(page, "postgres", await centre(page.getByTestId("palette-search")));
  await dragToCanvas(page, "postgres", await centre(page.locator(".react-flow__minimap")));
  await dragToCanvas(page, "postgres", await centre(page.locator(".react-flow__controls")));
  await expect(page.getByTestId("node")).toHaveCount(0);
});

test("palette search filters", async ({ page }) => {
  await page.getByTestId("palette-search").fill("redis");
  await expect(page.getByTestId("palette-item-redis")).toBeVisible();
  await expect(page.getByTestId("palette-item-postgres")).toBeHidden();
});

test("palette groups by role", async ({ page }) => {
  const palette = page.getByTestId("palette");
  await expect(palette.getByRole("heading", { name: "Database", level: 2 })).toBeVisible();
  await expect(palette.getByRole("heading", { name: "Cache", level: 2 })).toBeVisible();
  // Tailwind compiles: `rounded-md` on palette items resolves to 6px.
  await expect(page.getByTestId("palette-item-postgres")).toHaveCSS("border-radius", "6px");
  await expect(page.getByTestId("palette-item-note")).toBeVisible();
  await expect(page.getByTestId("palette-item-group")).toBeVisible();
});

test("note and group nodes render from the palette", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "note", { x: c.x - 250, y: c.y - 150 });
  await dragToCanvas(page, "group", { x: c.x + 150, y: c.y + 100 });
  await expect(page.locator("[data-testid=node][data-kind=note]")).toBeVisible();
  await expect(page.locator("[data-testid=node][data-kind=group]")).toBeVisible();
  await expect(page.locator("[data-testid=node][data-kind=group]").getByTestId("node-label")).toHaveText("Group");
});

test("dropping inside a group parents the node to it", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "group", c);
  const group = page.locator("[data-testid=node][data-kind=group]");
  await expect(group).toBeVisible();
  await dragToCanvas(page, "redis", await centre(group));
  const redis = page.locator("[data-testid=node][data-kind=redis]");
  await expect(redis).toBeVisible();
  const before = (await redis.boundingBox())!;

  // Drag the group by its label: a child moves with its parent.
  const handle = await centre(group.getByTestId("node-label"));
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x + 60, handle.y + 40, { steps: 10 });
  await page.mouse.up();

  await expect.poll(async () => (await redis.boundingBox())!.x - before.x).toBeGreaterThan(40);
  const after = (await redis.boundingBox())!;
  expect(after.y - before.y).toBeGreaterThan(25);
});

test("connecting two nodes renders a traffic edge", async ({ page }) => {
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
  const edge = page.getByTestId("edge");
  await expect(edge).toHaveCount(1);
  await expect(edge).toHaveAttribute("data-edge-kind", "traffic");

  // Hovering the edge recolours stroke and arrowhead together.
  const colours = () =>
    edge.evaluate((g) => ({
      stroke: getComputedStyle(g.querySelector("path.wl-edge-path")!).stroke,
      arrow: getComputedStyle(g.querySelector("marker path")!).fill,
    }));
  const idle = await colours();
  expect(idle.arrow).toBe(idle.stroke);
  const box = (await edge.locator("path.wl-edge-path").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => (await colours()).stroke).not.toBe(idle.stroke);
  const hovered = await colours();
  expect(hovered.arrow).toBe(hovered.stroke);
});

test("notes and groups cannot be connected", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "note", { x: c.x - 200, y: c.y });
  await dragToCanvas(page, "group", { x: c.x + 200, y: c.y });
  await expect(page.locator("[data-testid=node][data-kind=note] .react-flow__handle")).toHaveCount(0);
  await expect(page.locator("[data-testid=node][data-kind=group] .react-flow__handle")).toHaveCount(0);
});

test("resizing a group commits its new size", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "group", c);
  const group = page.locator("[data-testid=node][data-kind=group]");
  await group.getByTestId("node-label").click();
  const before = (await group.boundingBox())!;
  const handle = await centre(page.locator(".react-flow__resize-control.handle.bottom.right"));
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x + 80, handle.y + 50, { steps: 10 });
  await page.mouse.up();
  // Deselect: the size must persist from the doc, not the live preview.
  await page.mouse.click(c.x - 300, c.y - 220);
  await expect.poll(async () => (await group.boundingBox())!.width).toBeGreaterThan(before.width + 50);
  const after = (await group.boundingBox())!;
  expect(after.height).toBeGreaterThan(before.height + 30);
});
