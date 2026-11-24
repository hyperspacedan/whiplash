import { expect, test, type Browser, type Page } from "@playwright/test";
import { centre, dragToCanvas, newBoard, openBoard } from "./helpers";

const avatars = (page: Page) => page.locator('[data-testid^="presence-avatar-"]');
const cursors = (page: Page) => page.locator('[data-testid^="remote-cursor-"]');
const newRoom = () => `e2e-${Math.random().toString(36).slice(2, 10)}`;

async function openRoom(browser: Browser, room: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await openBoard(page, room);
  await expect(page.locator(".react-flow")).toBeVisible();
  await expect(page.getByTestId("topbar-connection")).toHaveAttribute("data-status", "connected");
  await expect(page.getByTestId("presence-self")).toBeVisible();
  return { context, page };
}

/** The display name behind the self avatar's title ("<name> (you) — click to rename"). */
async function selfName(page: Page): Promise<string> {
  const title = (await page.getByTestId("presence-self").getAttribute("title")) ?? "";
  return title.replace(/ \(you\).*$/, "");
}

async function rename(page: Page, name: string) {
  await page.getByTestId("presence-self").click();
  const input = page.getByTestId("presence-name-input");
  await expect(input).toBeFocused();
  await input.fill(name);
  await input.press("Enter");
  await expect(input).toHaveCount(0);
}

/** Moves the mouse over an empty spot of the canvas (a few steps, so pointermove fires). */
async function hoverCanvas(page: Page, dx = 0) {
  const c = await centre(page.locator(".react-flow__pane"));
  await page.mouse.move(c.x - 120 + dx, c.y - 80, { steps: 3 });
  await page.mouse.move(c.x - 100 + dx, c.y - 60, { steps: 3 });
}

test("two clients see each other's avatars, live cursors and renames; a closed tab leaves", async ({ browser }) => {
  const room = newRoom();
  const a = await openRoom(browser, room);
  const b = await openRoom(browser, room);
  try {
    // Each sees one avatar for the other, plus its own self avatar.
    await expect(avatars(a.page)).toHaveCount(1);
    await expect(avatars(b.page)).toHaveCount(1);
    const aName = await selfName(a.page);
    const bName = await selfName(b.page);
    await expect(avatars(b.page).first()).toHaveAttribute("title", aName);
    await expect(avatars(a.page).first()).toHaveAttribute("title", bName);
    await expect(a.page.getByTestId("presence-self")).toHaveCount(1);

    // A moves over the canvas: B shows A's cursor with A's name.
    await expect(cursors(b.page)).toHaveCount(0);
    await hoverCanvas(a.page);
    await expect(cursors(b.page)).toHaveCount(1);
    await expect(cursors(b.page).first()).toContainText(aName);
    await expect(cursors(a.page)).toHaveCount(0); // never your own cursor

    // A's mouse leaves the canvas (onto the inspector): B's copy disappears.
    const away = await centre(a.page.getByTestId("inspector"));
    await a.page.mouse.move(away.x, away.y, { steps: 3 });
    await expect(cursors(b.page)).toHaveCount(0);

    // A renames itself: B's avatar title and cursor tag follow.
    await rename(a.page, "Ada");
    await expect(a.page.getByTestId("presence-self")).toHaveText("A");
    await expect(avatars(b.page).first()).toHaveAttribute("title", "Ada");
    await expect(avatars(b.page).first()).toHaveText("A");
    await hoverCanvas(a.page, 40);
    await expect(cursors(b.page).first()).toContainText("Ada");

    // B's page closes: A drops B's avatar within 5 s.
    await b.page.close();
    await expect(avatars(a.page)).toHaveCount(0, { timeout: 5000 });
  } finally {
    await a.context.close();
    await b.context.close();
  }
});

test("the name persists across a reload in the same tab, and peers see it", async ({ browser }) => {
  const room = newRoom();
  const a = await openRoom(browser, room);
  const b = await openRoom(browser, room);
  try {
    await rename(a.page, "  Grace Hopper  ");
    expect(await selfName(a.page)).toBe("Grace Hopper");
    await a.page.reload();
    await expect(a.page.getByTestId("presence-self")).toBeVisible();
    expect(await selfName(a.page)).toBe("Grace Hopper");
    await expect(a.page.getByTestId("presence-self")).toHaveText("GH");
    await expect(avatars(b.page)).toHaveCount(1);
    await expect(avatars(b.page).first()).toHaveAttribute("title", "Grace Hopper");
  } finally {
    await a.context.close();
    await b.context.close();
  }
});

test("without sessionStorage, renaming keeps your colour for you and for peers", async ({ browser }) => {
  const room = newRoom();
  const context = await browser.newContext();
  await context.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    // Deterministic, varying Math.random: each fresh identity gets a different colour.
    let i = 0;
    Math.random = () => (++i * 0.618034) % 1;
  });
  const page = await context.newPage();
  const b = await openRoom(browser, room);
  try {
    await openBoard(page, room);
    await expect(page.getByTestId("topbar-connection")).toHaveAttribute("data-status", "connected");
    const self = page.getByTestId("presence-self");
    const colour = await self.evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(avatars(b.page)).toHaveCount(1);
    await expect(avatars(b.page).first()).toHaveCSS("background-color", colour);

    await rename(page, "Ada");
    await expect(avatars(b.page).first()).toHaveAttribute("title", "Ada");
    await expect(self).toHaveCSS("background-color", colour);
    await expect(avatars(b.page).first()).toHaveCSS("background-color", colour);
  } finally {
    await context.close();
    await b.context.close();
  }
});

test("renaming: Escape cancels, and Backspace/Delete never delete the selected node", async ({ browser }) => {
  const a = await openRoom(browser, newRoom());
  try {
    const page = a.page;
    const node = page.locator('[data-testid=node][data-kind="apiGateway"]');
    await dragToCanvas(page, "apiGateway", await centre(page.locator(".react-flow")));
    await expect(node).toHaveCount(1);
    await node.getByTestId("node-subtitle").click();
    const before = await selfName(page);

    await page.getByTestId("presence-self").click();
    const input = page.getByTestId("presence-name-input");
    await expect(input).toBeFocused();
    await input.press("End");
    await input.press("Backspace");
    await input.press("Delete");
    await input.press("Escape");
    await expect(input).toHaveCount(0);
    await expect(page.getByTestId("presence-self")).toBeFocused();
    await expect(node).toHaveCount(1);
    expect(await selfName(page)).toBe(before);
  } finally {
    await a.context.close();
  }
});

test("without a sync provider, presence shows only you and throws nothing", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (e) => pageErrors.push(e));
  await page.addInitScript(() => {
    window.WebSocket = class {
      constructor() {
        throw new SyntaxError("bad url");
      }
    } as unknown as typeof WebSocket;
  });
  await newBoard(page);
  await expect(page.locator(".react-flow")).toBeVisible();
  await expect(page.getByTestId("topbar-connection")).toHaveAttribute("data-status", "offline");
  await expect(page.getByTestId("presence-self")).toBeVisible();
  await expect(avatars(page)).toHaveCount(0);
  await hoverCanvas(page);
  await expect(cursors(page)).toHaveCount(0);
  await rename(page, "Solo");
  expect(await selfName(page)).toBe("Solo");
  expect(pageErrors).toEqual([]);
});
