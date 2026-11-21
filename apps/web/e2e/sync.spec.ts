import { expect, test, type Browser, type Page } from "@playwright/test";
import { centre, dragToCanvas } from "./helpers";

const ROOM_URL = /\/\?room=[A-Za-z0-9_-]{10}$/;

const nodesOf = (page: Page, kind: string) => page.locator(`[data-testid=node][data-kind="${kind}"]`);
const customItems = (page: Page) => page.locator('[data-testid^="palette-item-custom:"]');

async function openRoom(browser: Browser, room: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`/?room=${room}`);
  await expect(page.locator(".react-flow")).toBeVisible();
  await expect(page.getByTestId("topbar-connection")).toHaveAttribute("data-status", "connected");
  await expect(page.getByTestId("topbar-connection-label")).toHaveText("Live");
  await expect(page.getByTestId("topbar-connection")).toHaveText("Sync status: Live");
  return { context, page };
}

/** Create a def through the dialog (a rectangle icon) and return its id. */
async function createDef(page: Page, name: string): Promise<string> {
  const before = await customItems(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
  await page.getByTestId("topbar-custom").click();
  await page.getByTestId("custom-name").fill(name);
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
  return after.find((t) => !before.includes(t))!.replace("palette-item-custom:", "");
}

test("visiting / redirects to a fresh random room", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(ROOM_URL);
  await expect(page.locator(".react-flow")).toBeVisible();
});

test("an invalid room id is replaced by a fresh valid room", async ({ page }) => {
  await page.goto("/?room=bad%20id");
  await expect(page).toHaveURL(ROOM_URL);
  await expect(page.getByTestId("topbar-connection")).toHaveAttribute("data-status", "connected");
});

test("two clients in one room see each other's edits", async ({ browser }) => {
  const room = `e2e-${Math.random().toString(36).slice(2, 10)}`;
  const a = await openRoom(browser, room);
  const b = await openRoom(browser, room);
  try {
    // A drops a gateway; B sees it.
    const c = await centre(a.page.locator(".react-flow"));
    await dragToCanvas(a.page, "apiGateway", { x: c.x - 100, y: c.y });
    await expect(nodesOf(a.page, "apiGateway")).toHaveCount(1);
    await expect(nodesOf(b.page, "apiGateway")).toHaveCount(1);

    // A moves it; B's node moves too.
    const bBefore = (await nodesOf(b.page, "apiGateway").boundingBox())!;
    const from = await centre(nodesOf(a.page, "apiGateway").getByTestId("node-subtitle"));
    await a.page.mouse.move(from.x, from.y);
    await a.page.mouse.down();
    await a.page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
    await a.page.mouse.move(from.x + 180, from.y + 120, { steps: 8 });
    await a.page.mouse.up();
    await expect
      .poll(async () => {
        const box = (await nodesOf(b.page, "apiGateway").boundingBox())!;
        return Math.hypot(box.x - bBefore.x, box.y - bBefore.y);
      })
      .toBeGreaterThan(50);

    // B renames it via the inspector; A shows the new label.
    await nodesOf(b.page, "apiGateway").getByTestId("node-subtitle").click();
    await b.page.getByTestId("inspector-label").fill("edge-gw");
    await b.page.getByTestId("inspector-label").press("Enter");
    await expect(nodesOf(a.page, "apiGateway").getByTestId("node-label")).toHaveText("edge-gw");

    // A creates a custom component; it appears in B's palette.
    const id = await createDef(a.page, "Vitess cluster");
    await expect(b.page.getByTestId(`palette-item-custom:${id}`)).toBeVisible();
  } finally {
    await a.context.close();
    await b.context.close();
  }
});

test("an unreachable server on first load shows Offline, and the board still edits", async ({ page }) => {
  // Point every socket at a closed port: the connection is refused and never opens.
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(_url: string | URL, protocols?: string | string[]) {
        super("ws://127.0.0.1:1/unreachable", protocols);
      }
    };
  });
  await page.goto("/");
  await expect(page.locator(".react-flow")).toBeVisible();
  await expect(page.getByTestId("topbar-connection")).toHaveAttribute("data-status", "offline");
  await expect(page.getByTestId("topbar-connection-label")).toHaveText("Offline");
  await expect(page.getByTestId("topbar-connection")).toHaveText("Sync status: Offline");
  await dragToCanvas(page, "apiGateway", await centre(page.locator(".react-flow")));
  await expect(nodesOf(page, "apiGateway")).toHaveCount(1);
});

test("a WebSocket that throws on construction leaves a working local board", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (e) => pageErrors.push(e));
  await page.addInitScript(() => {
    window.WebSocket = class {
      constructor() {
        throw new SyntaxError("bad url");
      }
    } as unknown as typeof WebSocket;
  });
  await page.goto("/");
  await expect(page.locator(".react-flow")).toBeVisible();
  await expect(page.getByTestId("topbar-connection")).toHaveAttribute("data-status", "offline");
  await dragToCanvas(page, "apiGateway", await centre(page.locator(".react-flow")));
  await expect(nodesOf(page, "apiGateway")).toHaveCount(1);
  expect(pageErrors).toEqual([]);
});

test("share copies the room link and confirms with a toast", async ({ browser }) => {
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  try {
    await page.goto("/");
    await expect(page).toHaveURL(ROOM_URL);
    await page.getByTestId("topbar-share").click();
    await expect(page.getByTestId("toast")).toHaveText("Link copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
  } finally {
    await context.close();
  }
});
