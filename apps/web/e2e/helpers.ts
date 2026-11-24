import { boardPath } from "../src/sync/room";
import { expect, type Browser, type Locator, type Page } from "@playwright/test";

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

/** Go straight to a board. */
export async function openBoard(page: Page, room: string) {
  await page.goto(boardPath(room));
}

/** Start from the landing page and click New board; resolves once the editor is up. */
export async function newBoard(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page).toHaveURL(/\/board\/[A-Za-z0-9_-]{10}$/);
  await expect(page.locator(".react-flow")).toBeVisible();
}

export const newRoom = () => `e2e-${Math.random().toString(36).slice(2, 10)}`;

/** A fresh browser context on `room`, waiting until it is synced and has announced itself. */
export async function openRoom(browser: Browser, room: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await openBoard(page, room);
  await expect(page.locator(".react-flow")).toBeVisible();
  await expect(page.getByTestId("topbar-connection")).toHaveAttribute("data-status", "connected");
  await expect(page.getByTestId("presence-self")).toBeVisible();
  return { context, page };
}

/** Two isolated clients in one new room. */
export async function twoClients(browser: Browser) {
  const room = newRoom();
  const a = await openRoom(browser, room);
  const b = await openRoom(browser, room);
  return { a: a.page, b: b.page, close: () => Promise.all([a.context.close(), b.context.close()]) };
}

/** Import a file via the top bar, confirming the "replaces the board for everyone" dialog if others are present. */
export async function importFile(page: Page, file: string) {
  await page.getByTestId("topbar-import-input").setInputFiles(file);
  const confirm = page.getByTestId("import-confirm-import");
  const done = page.getByText(/^Imported \d+ component/);
  await confirm.or(done).first().waitFor();
  if (await confirm.isVisible()) await confirm.click();
}
