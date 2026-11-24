import { expect, test, type Page } from "@playwright/test";
import { centre, dragToCanvas, newBoard } from "./helpers";

test.beforeEach(async ({ page }) => {
  await newBoard(page);
  await expect(page.locator(".react-flow")).toBeVisible();
});

const customItems = (page: Page) => page.locator('[data-testid^="palette-item-custom:"]');
const nodesOf = (page: Page, kind: string) => page.locator(`[data-testid=node][data-kind="${kind}"]`);

/** Create a def through the dialog (a rectangle icon) and return its id. */
async function createDef(page: Page, name: string, role = "database"): Promise<string> {
  const before = await customItems(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
  await page.getByTestId("topbar-custom").click();
  await page.getByTestId("custom-name").fill(name);
  await page.getByTestId("custom-acts-like").selectOption(role);
  await page.getByTestId("pad-tool-rect").click();
  const box = (await page.getByTestId("pad-canvas").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 6 });
  await page.mouse.up();
  await page.getByTestId("custom-save").click();
  await expect(page.getByTestId("custom-dialog")).toHaveCount(0);
  await expect(customItems(page)).toHaveCount(before.length + 1);
  const after = await customItems(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
  const added = after.find((t) => !before.includes(t))!;
  return added.replace("palette-item-custom:", "");
}

async function placeTwo(page: Page, id: string) {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, `custom:${id}`, { x: c.x - 150, y: c.y });
  await dragToCanvas(page, `custom:${id}`, { x: c.x + 150, y: c.y });
  await expect(nodesOf(page, `custom:${id}`)).toHaveCount(2);
}

async function openMenu(page: Page, id: string) {
  await page.getByTestId(`palette-item-menu-${id}`).click();
}

test("empty board: the This board section offers to draw a component", async ({ page }) => {
  const section = page.getByTestId("palette-custom-section");
  await expect(section).toBeVisible();
  await section.getByRole("button", { name: "Draw your own component" }).click();
  await expect(page.getByRole("dialog", { name: "New custom component" })).toBeVisible();
});

test("place and connect: drawn icon, and the inspector shows the def read-only", async ({ page }) => {
  const id = await createDef(page, "Vitess cluster");
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "apiGateway", { x: c.x, y: c.y - 140 });
  await dragToCanvas(page, `custom:${id}`, { x: c.x, y: c.y + 120 });
  const node = nodesOf(page, `custom:${id}`);
  await expect(node).toHaveCount(1);
  expect(await node.getByTestId("drawing-svg").locator("path").count()).toBeGreaterThan(0);

  const gw = nodesOf(page, "apiGateway");
  await gw.hover();
  const from = await centre(gw.locator(".react-flow__handle-bottom"));
  const to = await centre(node.locator(".react-flow__handle-top"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByTestId("edge")).toHaveCount(1);

  await node.getByTestId("node-label").click();
  await expect(page.getByTestId("inspector-def-name")).toHaveText("Vitess cluster");
  await expect(page.getByTestId("inspector-def-acts-like")).toHaveText("Database");
  await expect(page.getByTestId("inspector-def-description")).toBeVisible();
  await page.getByTestId("inspector-edit-def").click();
  await expect(page.getByRole("dialog", { name: "Edit custom component" })).toBeVisible();
  await expect(page.getByTestId("custom-name")).toHaveValue("Vitess cluster");
});

test("edit updates every instance in one undo step", async ({ page }) => {
  const id = await createDef(page, "Vitess cluster");
  await placeTwo(page, id);
  const subtitles = nodesOf(page, `custom:${id}`).getByTestId("node-subtitle");

  await openMenu(page, id);
  await page.getByTestId(`palette-item-edit-${id}`).click();
  await expect(page.getByRole("dialog", { name: "Edit custom component" })).toBeVisible();
  await page.getByTestId("custom-name").fill("Vitess v2");
  await page.getByTestId("custom-save").click();
  await expect(page.getByTestId("custom-dialog")).toHaveCount(0);
  await expect(subtitles).toHaveText(["Vitess v2", "Vitess v2"]);
  await expect(nodesOf(page, `custom:${id}`).getByTestId("node-label")).toHaveText(["Vitess cluster", "Vitess cluster"]);

  await page.keyboard.press("Control+z");
  // Labels equal the def name again, so the subtitle falls back to the role.
  await expect(subtitles).toHaveText(["Database", "Database"]);
  await expect(page.getByTestId(`palette-item-custom:${id}`)).toContainText("Vitess cluster");
});

test("duplicate adds '<name> copy'", async ({ page }) => {
  const id = await createDef(page, "Vitess cluster");
  await openMenu(page, id);
  await page.getByTestId(`palette-item-duplicate-${id}`).click();
  await expect(customItems(page)).toHaveCount(2);
  await expect(customItems(page).nth(1)).toContainText("Vitess cluster copy");
  await expect(page.getByTestId(`palette-item-edit-${id}`)).toHaveCount(0);
});

test("delete in use: confirm, convert instances, undo restores both", async ({ page }) => {
  const id = await createDef(page, "Vitess cluster");
  await placeTwo(page, id);

  await openMenu(page, id);
  await page.getByTestId(`palette-item-delete-${id}`).click();
  const confirm = page.getByTestId("delete-def-confirm");
  await expect(confirm).toBeVisible();
  await expect(confirm).toHaveAttribute("role", "alertdialog");
  await expect(confirm).toContainText("2 components on this board use it");
  await expect(confirm).toContainText("Custom (deleted)");

  // Keys behind the confirm never reach the canvas.
  await page.keyboard.press("Delete");
  await page.keyboard.press("Control+z");
  await expect(confirm).toBeVisible();
  await expect(customItems(page)).toHaveCount(1);
  await page.getByTestId("delete-def-confirm-no").click();
  await expect(confirm).toHaveCount(0);
  await expect(customItems(page)).toHaveCount(1);
  await expect(nodesOf(page, `custom:${id}`)).toHaveCount(2);

  // Escape also cancels.
  await openMenu(page, id);
  await page.getByTestId(`palette-item-delete-${id}`).click();
  await expect(confirm).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(nodesOf(page, `custom:${id}`)).toHaveCount(2);

  await openMenu(page, id);
  await page.getByTestId(`palette-item-delete-${id}`).click();
  await page.getByTestId("delete-def-confirm-yes").click();
  await expect(confirm).toHaveCount(0);
  await expect(customItems(page)).toHaveCount(0);
  const deleted = nodesOf(page, "customDeleted");
  await expect(deleted).toHaveCount(2);
  await expect(deleted.getByTestId("node-subtitle")).toHaveText(["Custom (deleted)", "Custom (deleted)"]);
  await expect(deleted.getByTestId("node-label")).toHaveText(["Vitess cluster", "Vitess cluster"]);
  await expect(deleted.getByTestId("node-deleted-chip")).toHaveCount(2);

  await page.keyboard.press("Control+z");
  await expect(customItems(page)).toHaveCount(1);
  await expect(nodesOf(page, `custom:${id}`)).toHaveCount(2);
  await expect(deleted).toHaveCount(0);
});

test("delete in use: singular copy for one instance", async ({ page }) => {
  const id = await createDef(page, "Vitess cluster");
  await dragToCanvas(page, `custom:${id}`, await centre(page.locator(".react-flow")));
  await openMenu(page, id);
  await page.getByTestId(`palette-item-delete-${id}`).click();
  await expect(page.getByTestId("delete-def-confirm")).toContainText("1 component on this board uses it");
});

test("delete unused: no confirm, the item disappears at once", async ({ page }) => {
  const id = await createDef(page, "Vitess cluster");
  await openMenu(page, id);
  await page.getByTestId(`palette-item-delete-${id}`).click();
  await expect(page.getByTestId("delete-def-confirm")).toHaveCount(0);
  await expect(customItems(page)).toHaveCount(0);
  await expect(page.getByTestId("palette-custom-section")).toBeVisible();
});

test("def removed mid-drag: the drop is skipped with a toast and the drag ends cleanly", async ({ page, browser }) => {
  const id = await createDef(page, "Short-lived");
  // A peer in the same room deletes the def while the drag is in flight
  // (Ctrl+Z is ignored mid-drag, so the local user can't remove it).
  const peerContext = await browser.newContext();
  const peer = await peerContext.newPage();
  await peer.goto(page.url());
  await expect(peer.getByTestId(`palette-item-custom:${id}`)).toBeVisible();
  const from = await centre(page.getByTestId(`palette-item-custom:${id}`));
  const c = await centre(page.locator(".react-flow"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 5, { steps: 4 });
  await expect(page.getByTestId("palette-ghost")).toBeVisible();
  await peer.getByTestId(`palette-item-menu-${id}`).click();
  await peer.getByTestId(`palette-item-delete-${id}`).click();
  await expect(customItems(page)).toHaveCount(0);
  await peerContext.close();
  await page.mouse.move(c.x, c.y, { steps: 12 });
  await page.mouse.up();

  await expect(page.getByTestId("palette-ghost")).toHaveCount(0);
  await expect(page.getByTestId("toast")).toHaveText("That component was deleted");
  await expect(page.locator("[data-testid=node]")).toHaveCount(0);

  // The drag's listeners are gone and the next drag drops normally.
  await dragToCanvas(page, "apiGateway", c);
  await expect(nodesOf(page, "apiGateway")).toHaveCount(1);
  await expect(page.getByTestId("palette-ghost")).toHaveCount(0);
});
