import { expect, test, type Page } from "@playwright/test";
import { TOUR_AUTO_START_MS } from "../src/tour/timing";
import { centre, dragToCanvas, newBoard } from "./helpers";

// A negative check: wait well past the auto-start delay, then expect no tour.
const PAST_AUTO_START_MS = TOUR_AUTO_START_MS + 900;

// A first visit: no seeded "tour seen" flag (the config seeds it for every other spec).
test.use({ storageState: { cookies: [], origins: [] } });

async function expectCardInViewport(page: Page) {
  const box = await page.getByTestId("tour-card").boundingBox();
  const vp = page.viewportSize();
  if (!box || !vp) throw new Error("no card box or viewport");
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
}

function overlaps(a: { x: number; y: number; width: number; height: number }, b: typeof a) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

async function closeTour(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tour-card")).toBeHidden();
}

test("first visit shows the tour, Next/Back work, Done hides it, reload does not show it again", async ({ page }) => {
  await newBoard(page);
  const card = page.getByTestId("tour-card");
  const progress = page.getByTestId("tour-progress");
  const next = page.getByTestId("tour-next");
  await expect(card).toBeVisible();
  await expect(progress).toHaveText("1 of 9");
  await expectCardInViewport(page);

  await next.click();
  await expect(progress).toHaveText("2 of 9");
  // The spotlight animates into place: poll until it sits over the palette.
  await expect
    .poll(async () => {
      const s = await page.getByTestId("tour-spotlight").boundingBox();
      const p = await page.getByTestId("palette").boundingBox();
      return !!s && !!p && overlaps(s, p);
    })
    .toBe(true);

  await page.getByTestId("tour-back").click();
  await expect(progress).toHaveText("1 of 9");

  for (let i = 0; i < 12 && (await next.textContent())?.trim() !== "Done"; i++) {
    const before = await progress.textContent();
    await next.click();
    await expect(progress).not.toHaveText(before ?? "");
    await expectCardInViewport(page);
  }
  await expect(next).toHaveText("Done");
  await next.click();
  await expect(card).toBeHidden();

  await page.reload();
  await expect(page.locator(".react-flow")).toBeVisible();
  await page.waitForTimeout(PAST_AUTO_START_MS);
  await expect(card).toBeHidden();
});

test("Escape skips and the ? button replays from step 1", async ({ page }) => {
  await newBoard(page);
  await expect(page.getByTestId("tour-card")).toBeVisible();
  await closeTour(page);
  await page.getByTestId("topbar-tour").click();
  await expect(page.getByTestId("tour-card")).toBeVisible();
  await expect(page.getByTestId("tour-progress")).toHaveText("1 of 9");
});

test("keys do not reach the board while open", async ({ page }) => {
  await newBoard(page);
  await expect(page.getByTestId("tour-card")).toBeVisible();
  await closeTour(page);

  await dragToCanvas(page, "postgres", await centre(page.locator(".react-flow")));
  const nodes = page.locator(".react-flow__node");
  await expect(nodes).toHaveCount(1);

  await page.getByTestId("topbar-tour").click();
  await expect(page.getByTestId("tour-card")).toBeVisible();
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Delete");
  await closeTour(page);
  await expect(nodes).toHaveCount(1);
});
