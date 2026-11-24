import { expect, test, type Browser, type Page } from "@playwright/test";
import { centre, dragToCanvas, openBoard } from "./helpers";

const nodesOf = (page: Page, kind: string) => page.locator(`[data-testid=node][data-kind="${kind}"]`);
const customItems = (page: Page) => page.locator('[data-testid^="palette-item-custom:"]');
const newRoom = () => `e2e-${Math.random().toString(36).slice(2, 10)}`;

type Client = { page: Page; errors: string[]; close: () => Promise<void> };

/** Opens the room in a fresh context and collects page errors and console errors. */
async function openRoom(browser: Browser, room: string): Promise<Client> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await openBoard(page, room);
  await expect(page.locator(".react-flow")).toBeVisible();
  await expect(page.getByTestId("topbar-connection")).toHaveAttribute("data-status", "connected");
  return { page, errors, close: () => context.close() };
}

async function twoClients(browser: Browser) {
  const room = newRoom();
  const a = await openRoom(browser, room);
  const b = await openRoom(browser, room);
  return { a, b, close: async () => Promise.all([a.close(), b.close()]) };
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

async function menuAction(page: Page, id: string, action: "edit" | "delete") {
  await page.getByTestId(`palette-item-menu-${id}`).click();
  await page.getByTestId(`palette-item-${action}-${id}`).click();
}

const box = async (page: Page, kind: string) => (await nodesOf(page, kind).boundingBox())!;

test("a node selected in A and deleted by B closes A's inspector without errors", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    await dragToCanvas(a.page, "redis", await centre(a.page.locator(".react-flow")));
    await expect(nodesOf(b.page, "redis")).toHaveCount(1);
    await nodesOf(a.page, "redis").getByTestId("node-subtitle").click();
    await expect(a.page.getByTestId("inspector-label")).toBeVisible();

    await nodesOf(b.page, "redis").getByTestId("node-subtitle").click();
    await b.page.keyboard.press("Delete");
    await expect(nodesOf(a.page, "redis")).toHaveCount(0);
    await expect(a.page.getByTestId("inspector-label")).toHaveCount(0);
    await expect(a.page.getByTestId("inspector-empty")).toBeVisible();
    expect(a.errors).toEqual([]);
    expect(b.errors).toEqual([]);
  } finally {
    await close();
  }
});

test("a def deleted by B while A edits it: A is told, and Save creates a new def", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    const id = await createDef(a.page, "Ledger");
    await expect(b.page.getByTestId(`palette-item-custom:${id}`)).toBeVisible();

    await menuAction(a.page, id, "edit");
    const dialog = a.page.getByRole("dialog", { name: "Edit custom component" });
    await expect(dialog).toBeVisible();
    await expect(a.page.getByTestId("custom-def-deleted-notice")).toHaveCount(0);
    // The polite live region is mounted (and empty) before the notice, so screen readers announce it.
    const status = dialog.getByTestId("custom-dialog-status");
    await expect(status).toHaveAttribute("role", "status");
    await expect(status).toHaveText("");
    await a.page.getByTestId("custom-name").fill("Ledger v2");

    await menuAction(b.page, id, "delete"); // unused: no confirm
    await expect(customItems(b.page)).toHaveCount(0);

    const notice = a.page.getByTestId("custom-def-deleted-notice");
    await expect(notice).toHaveText("This component was deleted by someone else. Saving will create a new one.");
    await expect(a.page.getByTestId("custom-dialog-status")).toHaveText(
      "This component was deleted by someone else. Saving will create a new one.",
    );
    await expect(a.page.getByRole("dialog", { name: "New custom component" })).toBeVisible();
    // The draft is kept.
    await expect(a.page.getByTestId("custom-name")).toHaveValue("Ledger v2");

    await a.page.getByTestId("custom-save").click();
    await expect(a.page.getByTestId("custom-dialog")).toHaveCount(0);
    await expect(customItems(b.page)).toHaveCount(1);
    await expect(customItems(b.page)).toHaveText("Ledger v2");
    await expect(b.page.getByTestId(`palette-item-custom:${id}`)).toHaveCount(0);
  } finally {
    await close();
  }
});

test("the delete confirm keeps its count live and closes when a peer deletes the def", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    const id = await createDef(a.page, "Ledger");
    const c = await centre(a.page.locator(".react-flow"));
    await dragToCanvas(a.page, `custom:${id}`, { x: c.x - 120, y: c.y });
    await expect(nodesOf(b.page, `custom:${id}`)).toHaveCount(1);

    await menuAction(a.page, id, "delete");
    const confirm = a.page.getByTestId("delete-def-confirm");
    await expect(confirm).toContainText("1 component on this board uses it");
    const status = a.page.getByTestId("palette-custom-status");
    await expect(status).toHaveAttribute("role", "status");
    await expect(status).toHaveText("");

    // B adds an instance: A's count follows.
    const cb = await centre(b.page.locator(".react-flow"));
    await dragToCanvas(b.page, `custom:${id}`, { x: cb.x + 120, y: cb.y + 60 });
    await expect(confirm).toContainText("2 components on this board use it");

    // B deletes the def: A's confirm cancels itself.
    await menuAction(b.page, id, "delete");
    await b.page.getByTestId("delete-def-confirm-yes").click();
    await expect(confirm).toHaveCount(0);
    await expect(status).toHaveText("“Ledger” was deleted by someone else.");
    await expect(nodesOf(a.page, "customDeleted")).toHaveCount(2);
    expect(a.errors).toEqual([]);
  } finally {
    await close();
  }
});

/** Drag a palette item onto the canvas, pressing `keys` while the ghost is showing. */
async function dragPressing(page: Page, kind: string, to: { x: number; y: number }, keys: string[]) {
  const item = page.getByTestId(`palette-item-${kind}`);
  await item.scrollIntoViewIfNeeded();
  const from = await centre(item);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 5, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await expect(page.getByTestId("palette-ghost")).toBeVisible();
  for (const k of keys) await page.keyboard.press(k);
  await page.mouse.move(to.x + 10, to.y + 5, { steps: 2 });
  await page.mouse.up();
}

test("undo/redo keys during a palette drag are ignored and the drop still places the node", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    const c = await centre(a.page.locator(".react-flow"));
    await dragToCanvas(a.page, "redis", { x: c.x - 150, y: c.y });
    await expect(nodesOf(a.page, "redis")).toHaveCount(1);

    // Ctrl+Z mid-drag would undo the redis drop.
    await dragPressing(a.page, "postgres", { x: c.x + 150, y: c.y }, ["Control+z"]);
    await expect(nodesOf(a.page, "postgres")).toHaveCount(1);
    await expect(nodesOf(a.page, "redis")).toHaveCount(1);
    await expect(nodesOf(b.page, "postgres")).toHaveCount(1);
    await expect(nodesOf(b.page, "redis")).toHaveCount(1);

    // Outside a drag, Ctrl+Z works (undoes the postgres drop), leaving it on the redo stack.
    await a.page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await a.page.keyboard.press("Control+z");
    await expect(nodesOf(a.page, "postgres")).toHaveCount(0);

    // Ctrl+Y / Ctrl+Shift+Z mid-drag would redo it.
    await dragPressing(a.page, "redis", { x: c.x, y: c.y + 120 }, ["Control+y", "Control+Shift+z"]);
    await expect(nodesOf(a.page, "redis")).toHaveCount(2);
    await expect(nodesOf(a.page, "postgres")).toHaveCount(0);
    await expect(nodesOf(b.page, "redis")).toHaveCount(2);
    await expect(nodesOf(b.page, "postgres")).toHaveCount(0);
  } finally {
    await close();
  }
});

test("a selection drag of two nodes is one undo step, and B sees both move back", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    const c = await centre(a.page.locator(".react-flow"));
    await dragToCanvas(a.page, "redis", { x: c.x - 120, y: c.y });
    await dragToCanvas(a.page, "postgres", { x: c.x + 120, y: c.y });
    await expect(nodesOf(b.page, "redis")).toHaveCount(1);
    await expect(nodesOf(b.page, "postgres")).toHaveCount(1);
    const bRedis0 = await box(b.page, "redis");
    const bPg0 = await box(b.page, "postgres");

    // Shift+drag a selection box around both nodes.
    const r = await box(a.page, "redis");
    const p = await box(a.page, "postgres");
    await a.page.keyboard.down("Shift");
    await a.page.mouse.move(r.x - 30, Math.min(r.y, p.y) - 30);
    await a.page.mouse.down();
    await a.page.mouse.move(p.x + p.width + 30, Math.max(r.y + r.height, p.y + p.height) + 30, { steps: 8 });
    await a.page.mouse.up();
    await a.page.keyboard.up("Shift");
    const rect = a.page.locator(".react-flow__nodesselection-rect");
    await expect(rect).toBeVisible();

    // Drag the selection (both nodes) by its rectangle, pausing longer than the capture timeout.
    const from = await centre(rect);
    await a.page.mouse.move(from.x, from.y);
    await a.page.mouse.down();
    await a.page.mouse.move(from.x + 40, from.y + 30, { steps: 4 });
    await a.page.waitForTimeout(700);
    await a.page.mouse.move(from.x + 120, from.y + 90, { steps: 8 });
    await a.page.mouse.up();
    await expect.poll(async () => (await box(b.page, "redis")).x - bRedis0.x).toBeGreaterThan(60);
    await expect.poll(async () => (await box(b.page, "postgres")).x - bPg0.x).toBeGreaterThan(60);

    await a.page.keyboard.press("Control+z");
    await expect.poll(async () => Math.abs((await box(b.page, "redis")).x - bRedis0.x)).toBeLessThan(3);
    await expect.poll(async () => Math.abs((await box(b.page, "postgres")).x - bPg0.x)).toBeLessThan(3);
    await expect(nodesOf(a.page, "redis")).toHaveCount(1);
    await expect(nodesOf(a.page, "postgres")).toHaveCount(1);
  } finally {
    await close();
  }
});
