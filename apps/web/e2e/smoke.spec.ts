import { test, expect } from "@playwright/test";

test("home renders", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Whiplash" })).toBeVisible();
  // Proves the Tailwind pipeline runs: text-3xl => 30px, font-bold => 700.
  await expect(page.getByRole("heading", { name: "Whiplash" })).toHaveCSS("font-size", "30px");
  await expect(page.getByRole("heading", { name: "Whiplash" })).toHaveCSS("font-weight", "700");
});
