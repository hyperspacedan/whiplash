import { expect, test } from "@playwright/test";
import { newBoard } from "./helpers";

const BOARD_URL = /\/board\/[A-Za-z0-9_-]{10}$/;

test("the landing has a heading, a New board button and a GitHub link", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "New board" })).toBeVisible();
  await expect(page.getByRole("link", { name: /GitHub/ })).toHaveAttribute(
    "href",
    "https://github.com/hyperspacedan/whiplash",
  );
});

test("New board opens a fresh room with the editor", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page).toHaveURL(BOARD_URL);
  await expect(page.locator(".react-flow")).toBeVisible();
});

test("a legacy /?room= link redirects to /board/<id>", async ({ page }) => {
  await page.goto("/?room=abc_DEF-1");
  await expect(page).toHaveURL(/\/board\/abc_DEF-1$/);
  await expect(page.locator(".react-flow")).toBeVisible();
});

test("a legacy /?room= link with an invalid id lands on the landing", async ({ page }) => {
  await page.goto("/?room=bad%20id");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("button", { name: "New board" })).toBeVisible();
});

test("an invalid board id shows the board 404 with a way to start a new board", async ({ page }) => {
  const response = await page.goto("/board/bad%20id");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Board not found");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page).toHaveURL(BOARD_URL);
});

test("an unknown URL shows the generic 404 with a way to start a new board", async ({ page }) => {
  const response = await page.goto("/nope");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page).toHaveURL(BOARD_URL);
});

test("share copies a /board/<id> URL", async ({ browser }) => {
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  try {
    await newBoard(page);
    await page.getByTestId("topbar-share").click();
    await expect(page.getByTestId("toast")).toHaveText("Link copied");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/\/board\/[A-Za-z0-9_-]{10}$/);
    expect(copied).toBe(page.url());
  } finally {
    await context.close();
  }
});
