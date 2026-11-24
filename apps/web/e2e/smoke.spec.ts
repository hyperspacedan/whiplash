import { test, expect } from "@playwright/test";
import { newBoard } from "./helpers";

test("home renders", async ({ page }) => {
  await newBoard(page);
  await expect(page.getByRole("heading", { name: "Whiplash" })).toBeVisible();
  // The skeleton shows the heading too; the real editor has the canvas.
  await expect(page.locator(".react-flow")).toBeVisible();
});
