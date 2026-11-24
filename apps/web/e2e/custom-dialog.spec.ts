import { expect, test, type Page } from "@playwright/test";
import { centre, dragToCanvas, newBoard } from "./helpers";

test.beforeEach(async ({ page }) => {
  await newBoard(page);
  await expect(page.locator(".react-flow")).toBeVisible();
});

const customItems = (page: Page) => page.locator('[data-testid^="palette-item-custom:"]');

async function openDialog(page: Page) {
  await page.getByTestId("topbar-custom").click();
  await expect(page.getByTestId("custom-dialog")).toBeVisible();
}

/** Drag on the pad between two points given as fractions (0-1) of its size. */
async function drawOnPad(page: Page, from: [number, number], to: [number, number], steps = 8) {
  const box = await page.getByTestId("pad-canvas").boundingBox();
  if (!box) throw new Error("pad has no bounding box");
  const at = ([fx, fy]: [number, number]) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
  const a = at(from);
  const b = at(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    // Bend the path a little so pen strokes are not straight lines.
    await page.mouse.move(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t + Math.sin(t * Math.PI) * 12);
  }
  await page.mouse.up();
}

test("create: draws an icon and adds the component to the palette's This board section", async ({ page }) => {
  await expect(customItems(page)).toHaveCount(0);
  await openDialog(page);
  const dialog = page.getByTestId("custom-dialog");
  await expect(dialog).toHaveAttribute("role", "dialog");
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await expect(page.getByRole("dialog", { name: "New custom component" })).toBeVisible();

  await page.getByTestId("custom-name").fill("Vitess cluster");
  await page.getByTestId("custom-description").fill("Sharded MySQL; 4 shards, vtgate routing");
  await page.getByTestId("custom-acts-like").selectOption("database");

  const usage = page.getByTestId("pad-usage");
  await expect(usage).toHaveText("0/200 · 0/20 KB");
  await page.getByTestId("pad-tool-rect").click();
  await drawOnPad(page, [0.2, 0.2], [0.7, 0.6]);
  await page.getByTestId("pad-tool-pen").click();
  await page.getByTestId("pad-color-blue").click();
  await drawOnPad(page, [0.15, 0.8], [0.85, 0.75]);
  await expect(page.getByTestId("custom-preview").locator("svg path")).not.toHaveCount(0);
  await expect(usage).toHaveText(/^2\/200 · \d+(\.\d)?\/20 KB$/);
  await expect(usage).not.toHaveClass(/text-danger/);

  await page.getByTestId("custom-save").click();
  await expect(page.getByTestId("custom-dialog")).toHaveCount(0);
  await expect(page.getByTestId("topbar-custom")).toBeFocused();

  // The save is one undo step: a single Ctrl+Z removes the definition again.
  await page.keyboard.press("Control+z");
  await expect(customItems(page)).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");

  const section = page.getByTestId("palette-custom-section");
  await expect(section).toBeVisible();
  await expect(section).toContainText("This board");
  const item = customItems(page);
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("Vitess cluster");
  expect(await item.locator("svg path").count()).toBeGreaterThan(0);

  // The palette's drag path places custom kinds like built-ins.
  const kind = (await item.getAttribute("data-testid"))!.replace("palette-item-", "");
  await dragToCanvas(page, kind, await centre(page.locator(".react-flow")));
  await expect(page.locator(`[data-testid=node][data-kind="${kind}"]`)).toHaveCount(1);
  await expect(page.locator(`[data-testid=node][data-kind="${kind}"]`).getByTestId("node-label")).toHaveText(
    "Vitess cluster",
  );
});

test("cancel writes nothing: Escape and the Cancel button", async ({ page }) => {
  for (const close of ["escape", "button"] as const) {
    await openDialog(page);
    await page.getByTestId("custom-name").fill("Throwaway");
    await page.getByTestId("pad-tool-rect").click();
    await drawOnPad(page, [0.2, 0.2], [0.6, 0.6]);
    if (close === "escape") await page.keyboard.press("Escape");
    else await page.getByTestId("custom-cancel").click();
    await expect(page.getByTestId("custom-dialog")).toHaveCount(0);
    await expect(customItems(page)).toHaveCount(0);
    await expect(page.getByTestId("palette-custom-new")).toBeVisible();
    await expect(page.getByTestId("topbar-undo")).toBeDisabled();
  }
  // Reopening starts from a blank form.
  await openDialog(page);
  await expect(page.getByTestId("custom-name")).toHaveValue("");
  await expect(page.getByTestId("custom-preview").locator("svg path")).toHaveCount(0);
});

test("keys inside the dialog never reach the canvas", async ({ page }) => {
  await dragToCanvas(page, "microservice", await centre(page.locator(".react-flow")));
  const node = page.locator("[data-testid=node][data-kind=microservice]");
  await expect(node).toHaveCount(1);
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);

  await openDialog(page);
  await page.getByTestId("pad-canvas").focus();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("custom-dialog")).toHaveCount(0);
  await expect(node).toHaveCount(1);
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
});

for (const where of ["backdrop", "heading", "preview", "disabled-button"] as const) {
  test(`keys stay in the dialog after clicking the ${where}`, async ({ page }) => {
    await dragToCanvas(page, "microservice", await centre(page.locator(".react-flow")));
    const node = page.locator("[data-testid=node][data-kind=microservice]");
    await expect(node).toHaveCount(1);

    await openDialog(page);
    if (where === "backdrop") await page.mouse.click(5, 300);
    else if (where === "heading") await page.getByRole("heading", { name: "New custom component" }).click();
    else if (where === "preview") await page.getByTestId("custom-preview").click();
    else {
      // pad-clear disables itself once the pad is empty, dropping the focus it just took.
      await page.getByTestId("pad-tool-rect").click();
      await drawOnPad(page, [0.2, 0.2], [0.6, 0.6]);
      await page.getByTestId("pad-clear").click();
      await expect(page.getByTestId("pad-clear")).toBeDisabled();
    }
    await expect(page.getByTestId("custom-dialog")).toBeVisible();
    expect(await page.evaluate(() => !!document.activeElement?.closest("[data-testid=custom-dialog]"))).toBe(true);

    await page.keyboard.press("Delete");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("[data-testid=custom-dialog]"))).toBe(true);
    await expect(node).toHaveCount(1);
    await expect(page.getByTestId("topbar-undo")).toBeEnabled(); // the drop is still undoable, so nothing was undone

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("custom-dialog")).toHaveCount(0);
    await expect(node).toHaveCount(1);
  });
}

test("validation: an empty name shows a friendly error", async ({ page }) => {
  await openDialog(page);
  await page.getByTestId("custom-save").click();
  await expect(page.getByTestId("custom-error")).toHaveText("Name is required");
  await expect(page.getByTestId("custom-dialog")).toBeVisible();
  await expect(customItems(page)).toHaveCount(0);
  // Changing the drawing clears the stale error.
  await page.getByTestId("pad-tool-rect").click();
  await drawOnPad(page, [0.2, 0.2], [0.6, 0.6]);
  await expect(page.getByTestId("custom-error")).toHaveText("");
});

test("text shapes render literally; Escape in the text input cancels only the input", async ({ page }) => {
  await openDialog(page);
  await page.getByTestId("pad-tool-text").click();
  const pad = await page.getByTestId("pad-canvas").boundingBox();
  if (!pad) throw new Error("pad has no bounding box");

  await page.mouse.click(pad.x + pad.width * 0.1, pad.y + pad.height * 0.5);
  const input = page.getByTestId("pad-text-input");
  await expect(input).toBeFocused();
  await input.fill("<img src=x onerror=alert(1)>");
  await input.press("Enter");
  await expect(input).toHaveCount(0);

  const preview = page.getByTestId("custom-preview");
  await expect(preview.locator("text")).toHaveText("<img src=x onerror=alert(1)>");
  await expect(preview.locator("img")).toHaveCount(0);
  await expect(page.getByTestId("custom-dialog").locator("img")).toHaveCount(0);

  await page.mouse.click(pad.x + pad.width * 0.2, pad.y + pad.height * 0.8);
  await page.getByTestId("pad-text-input").fill("discard me");
  await page.getByTestId("pad-text-input").press("Escape");
  await expect(page.getByTestId("pad-text-input")).toHaveCount(0);
  await expect(page.getByTestId("custom-dialog")).toBeVisible();
  await expect(preview.locator("text")).toHaveCount(1);
});

test("select tool: pick, resize, delete; Tab stays inside the dialog", async ({ page }) => {
  await openDialog(page);
  await page.getByTestId("pad-tool-rect").click();
  await drawOnPad(page, [0.3, 0.3], [0.5, 0.5], 2);
  await page.getByTestId("pad-tool-select").click();
  const pad = (await page.getByTestId("pad-canvas").boundingBox())!;
  await page.mouse.click(pad.x + pad.width * 0.4, pad.y + pad.height * 0.4);
  await expect(page.getByTestId("pad-handle-se")).toHaveCount(1);

  const se = await centre(page.getByTestId("pad-handle-se"));
  await page.mouse.move(se.x, se.y);
  await page.mouse.down();
  await page.mouse.move(pad.x + pad.width * 0.8, pad.y + pad.height * 0.8, { steps: 4 });
  await page.mouse.up();
  const after = await centre(page.getByTestId("pad-handle-se"));
  expect(after.x).toBeGreaterThan(se.x + pad.width * 0.2);

  await page.getByTestId("pad-delete").click();
  await expect(page.getByTestId("pad-handle-se")).toHaveCount(0);
  await expect(page.getByTestId("custom-preview").locator("svg path")).toHaveCount(0);
  await page.getByTestId("pad-undo").click();
  await expect(page.getByTestId("custom-preview").locator("svg path")).not.toHaveCount(0);

  for (let i = 0; i < 40; i++) await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("[data-testid=custom-dialog]"))).toBe(true);
});
