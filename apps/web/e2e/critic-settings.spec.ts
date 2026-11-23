import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { openRoom, twoClients } from "./helpers";

const SECRET = "sk-e2e-SECRET";
const fixture = (n: string) => path.join(__dirname, "fixtures", n);
const nodesOf = (page: Page, kind: string) => page.locator(`[data-testid=node][data-kind="${kind}"]`);

async function openSettings(page: Page) {
  await page.getByTestId("critic-settings-open").click();
  await expect(page.getByTestId("settings-dialog")).toBeVisible();
}

async function selfName(page: Page): Promise<string> {
  const title = (await page.getByTestId("presence-self").getAttribute("title")) ?? "";
  return title.replace(/ \(you\).*$/, "");
}

test("settings persist across reload and the key never reaches the doc or awareness", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    await openSettings(a);
    await a.getByTestId("settings-provider-openai").check();
    await a.getByTestId("settings-preset-openrouter").click();
    await expect(a.getByTestId("settings-base-url")).toHaveValue("https://openrouter.ai/api/v1");
    await expect(a.getByTestId("settings-model")).toHaveValue("openai/gpt-4.1-mini");
    await a.getByTestId("settings-api-key").fill(SECRET);
    await expect(a.getByTestId("settings-api-key")).toHaveAttribute("type", "password");
    await a.getByTestId("settings-save").click();
    await expect(a.getByTestId("settings-dialog")).toHaveCount(0);

    await a.reload();
    await expect(a.getByTestId("topbar-connection")).toHaveAttribute("data-status", "connected");
    await openSettings(a);
    await expect(a.getByTestId("settings-provider-openai")).toBeChecked();
    await expect(a.getByTestId("settings-base-url")).toHaveValue("https://openrouter.ai/api/v1");
    await expect(a.getByTestId("settings-model")).toHaveValue("openai/gpt-4.1-mini");
    await expect(a.getByTestId("settings-api-key")).toHaveValue(SECRET);
    await a.getByTestId("settings-cancel").click();
    await expect(a.getByTestId("settings-dialog")).toHaveCount(0);

    // Give the doc something to carry, then check the export and the peer's page.
    await a.getByTestId("topbar-import-input").setInputFiles(fixture("gateway-postgres.json"));
    await expect(nodesOf(b, "postgres")).toHaveCount(1);
    const [download] = await Promise.all([a.waitForEvent("download"), a.getByTestId("topbar-export").click()]);
    expect(readFileSync((await download.path())!, "utf8")).not.toContain(SECRET);

    const aName = await selfName(a);
    const avatars = b.locator('[data-testid^="presence-avatar-"]');
    await expect(avatars).toHaveCount(1);
    await expect(avatars).toHaveAttribute("title", aName);
    expect(await b.content()).not.toContain(SECRET);
  } finally {
    await close();
  }
});

test("test connection under mock reports ok", async ({ browser }) => {
  const room = `e2e-${Math.random().toString(36).slice(2, 10)}`;
  const { context, page } = await openRoom(browser, room);
  try {
    await openSettings(page);
    await page.getByTestId("settings-provider-server").check();
    await page.getByTestId("settings-test").click();
    await expect(page.getByTestId("settings-test-result")).toContainText("Connected");
  } finally {
    await context.close();
  }
});

test("Escape closes the dialog without deleting the selected node", async ({ browser }) => {
  const room = `e2e-${Math.random().toString(36).slice(2, 10)}`;
  const { context, page } = await openRoom(browser, room);
  try {
    await page.getByTestId("topbar-import-input").setInputFiles(fixture("gateway-postgres.json"));
    await nodesOf(page, "postgres").getByTestId("node-subtitle").click();
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);

    await openSettings(page);
    await page.keyboard.press("Delete");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
    await expect(nodesOf(page, "postgres")).toHaveCount(1);
    await expect(nodesOf(page, "apiGateway")).toHaveCount(1);
  } finally {
    await context.close();
  }
});
