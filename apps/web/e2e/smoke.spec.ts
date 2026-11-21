import { test, expect } from "@playwright/test";

test("home renders", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Whiplash" })).toBeVisible();
  // The skeleton shows the heading too; the real editor has the canvas.
  await expect(page.locator(".react-flow")).toBeVisible();
});
