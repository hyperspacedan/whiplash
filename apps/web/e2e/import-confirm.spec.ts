import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { newBoard, twoClients } from "./helpers";

const fixture = path.join(__dirname, "fixtures", "gateway-postgres.json");
const pick = (page: Page) => page.getByTestId("topbar-import-input").setInputFiles(fixture);
const nodes = (page: Page) => page.locator('[data-testid="node"][data-kind="postgres"]');

test("alone: no dialog, the import toast appears", async ({ page }) => {
  await newBoard(page);
  await pick(page);
  await expect(page.getByTestId("import-confirm")).toHaveCount(0);
  await expect(page.getByText(/^Imported \d+ component/)).toBeVisible();
  await expect(nodes(page)).toHaveCount(1);
});

test("with another person: Cancel leaves the board, Import replaces it for both", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    await expect(a.locator('[data-testid^="presence-avatar-"]')).toHaveCount(1);
    await pick(a);
    const dialog = a.getByRole("dialog");
    await expect(dialog).toContainText("This replaces the board for everyone here (1 other person). Import anyway?");
    await expect(a.getByTestId("import-confirm-cancel")).toBeFocused();

    await a.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(a.getByTestId("topbar-import")).toBeFocused();
    await expect(nodes(b)).toHaveCount(0);

    await pick(a);
    await a.getByTestId("import-confirm-cancel").click();
    await expect(dialog).toHaveCount(0);
    await expect(nodes(b)).toHaveCount(0);

    await pick(a);
    await a.getByTestId("import-confirm-import").click();
    await expect(dialog).toHaveCount(0);
    await expect(nodes(a)).toHaveCount(1);
    await expect(nodes(b)).toHaveCount(1);
  } finally {
    await close();
  }
});
