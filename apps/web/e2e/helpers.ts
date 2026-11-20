import type { Locator, Page } from "@playwright/test";

export async function centre(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no bounding box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Pointer-drag a palette item onto the canvas at (x, y) — mirrors a real user drag. */
export async function dragToCanvas(page: Page, kind: string, to: { x: number; y: number }) {
  const item = page.getByTestId(`palette-item-${kind}`);
  await item.scrollIntoViewIfNeeded();
  const from = await centre(item);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 5, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}
