import { expect, test, type Locator, type Page } from "@playwright/test";
import { centre, dragToCanvas, newBoard } from "./helpers";

test.beforeEach(async ({ page }) => {
  await newBoard(page);
  await expect(page.locator(".react-flow")).toBeVisible();
});

async function dragBy(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 6 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await page.mouse.up();
}

async function left(l: Locator) {
  return (await l.boundingBox())!.x;
}

test("dragging an existing node into a group parents it; dragging out un-parents it", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "group", c);
  const group = page.locator("[data-testid=node][data-kind=group]");
  await expect(group).toBeVisible();
  // Drop redis clear of the group (to its right) so it starts un-parented.
  await dragToCanvas(page, "redis", { x: c.x + 340, y: c.y + 60 });
  const redis = page.locator("[data-testid=node][data-kind=redis]");
  await expect(redis).toBeVisible();

  // Not parented yet: moving the group leaves redis alone.
  const g0 = await left(group);
  const r0 = await left(redis);
  await dragBy(page, await centre(group.getByTestId("node-label")), -60, 0);
  await expect.poll(() => left(group)).toBeLessThan(g0 - 40);
  expect(Math.abs((await left(redis)) - r0)).toBeLessThan(5);

  // Drag redis into the group.
  const gb = (await group.boundingBox())!;
  const rc = await centre(redis);
  await dragBy(page, await centre(redis.getByTestId("node-label")), gb.x + gb.width / 2 - rc.x, gb.y + gb.height / 2 + 20 - rc.y);
  const inside = await left(redis);
  const gInside = await left(group);
  await dragBy(page, await centre(group.getByTestId("node-label")), 100, 0);
  await expect.poll(async () => (await left(group)) - gInside).toBeGreaterThan(80);
  // The child moved by the same amount as its parent.
  expect(Math.abs((await left(redis)) - inside - ((await left(group)) - gInside))).toBeLessThan(5);

  // Drag redis back out: it un-parents and no longer follows the group.
  const g2 = (await group.boundingBox())!;
  const rl = await centre(redis.getByTestId("node-label"));
  await dragBy(page, rl, 0, -(rl.y - g2.y) - 120);
  const outside = await left(redis);
  const gBefore = await left(group);
  await dragBy(page, await centre(group.getByTestId("node-label")), 100, 0);
  await expect.poll(() => left(group)).toBeGreaterThan(gBefore + 80);
  expect(Math.abs((await left(redis)) - outside)).toBeLessThan(5);
});

test("note text is edited by double-click", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "note", c);
  const note = page.locator("[data-testid=node][data-kind=note]");
  await expect(note).toBeVisible();
  await note.dblclick();
  const area = page.getByTestId("note-text-input");
  await area.fill("Assume 10k RPS peak");
  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
  await expect(note).toContainText("Assume 10k RPS peak");
  await expect(area).toHaveCount(0);
});

test("Escape cancels a note edit and Ctrl+Enter commits", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "note", c);
  const note = page.locator("[data-testid=node][data-kind=note]");
  const area = page.getByTestId("note-text-input");
  await note.dblclick();
  await area.fill("Original");
  await area.press("Control+Enter");
  await expect(area).toHaveCount(0);
  await expect(note).toContainText("Original");

  await note.dblclick();
  await area.pressSequentially(" extra");
  await area.press("Escape");
  await expect(area).toHaveCount(0);
  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
  await expect(note).toContainText("Original");
  await expect(note).not.toContainText("extra");
});
