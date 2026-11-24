import { expect, test, type Page } from "@playwright/test";
import { centre, dragToCanvas, newBoard } from "./helpers";

test.beforeEach(async ({ page }) => {
  await newBoard(page);
  await expect(page.locator(".react-flow")).toBeVisible();
});

const svc = (page: Page) => page.locator("[data-testid=node][data-kind=microservice]");

async function dropMicroservice(page: Page) {
  await dragToCanvas(page, "microservice", await centre(page.locator(".react-flow")));
  await expect(svc(page)).toHaveCount(1);
}

async function connectGatewayToPostgres(page: Page) {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "apiGateway", { x: c.x, y: c.y - 140 });
  await dragToCanvas(page, "postgres", { x: c.x, y: c.y + 120 });
  const gw = page.locator("[data-testid=node][data-kind=apiGateway]");
  const pg = page.locator("[data-testid=node][data-kind=postgres]");
  await gw.hover();
  const from = await centre(gw.locator(".react-flow__handle-bottom"));
  const to = await centre(pg.locator(".react-flow__handle-top"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByTestId("edge")).toHaveCount(1);
  return { gw, pg };
}

test("rename inline", async ({ page }) => {
  await dropMicroservice(page);
  await svc(page).getByTestId("node-label").dblclick();
  const input = svc(page).locator("input.nodrag");
  await input.fill("orders-svc");
  await input.press("Enter");
  await expect(svc(page).getByTestId("node-label")).toHaveText("orders-svc");
  // Escape cancels
  await svc(page).getByTestId("node-label").dblclick();
  await svc(page).locator("input.nodrag").fill("nope");
  await svc(page).locator("input.nodrag").press("Escape");
  await expect(svc(page).getByTestId("node-label")).toHaveText("orders-svc");
  // Backspace in the input does not delete the node
  await svc(page).getByTestId("node-label").dblclick();
  await svc(page).locator("input.nodrag").press("Backspace");
  await svc(page).locator("input.nodrag").press("Enter");
  await expect(svc(page)).toHaveCount(1);
});

test("set metadata", async ({ page }) => {
  await dropMicroservice(page);
  await svc(page).getByTestId("node-label").click();
  await page.getByTestId("inspector-rps").fill("800");
  await page.getByTestId("inspector-capacity").fill("1000");
  await page.getByTestId("inspector-replicas").fill("3");
  await page.getByTestId("inspector-notes").fill("hot path");
  await page.getByTestId("inspector-notes").blur();
  // Compact formatting: 1000 renders as "1K".
  await expect(svc(page).getByTestId("node-load")).toContainText("800 / 1K rps");
  await expect(svc(page).getByTestId("node-replicas")).toHaveText("×3");
  await expect(page.getByTestId("inspector-notes")).toHaveValue("hot path");
});

test("rejects invalid number", async ({ page }) => {
  await dropMicroservice(page);
  await svc(page).getByTestId("node-label").click();
  await page.getByTestId("inspector-replicas").fill("3");
  await page.getByTestId("inspector-replicas").press("Enter");
  await expect(svc(page).getByTestId("node-replicas")).toHaveText("×3");
  await page.getByTestId("inspector-replicas").fill("0");
  await page.getByTestId("inspector-replicas").press("Enter");
  const msg = "Replicas must be a whole number, 1 or more";
  await expect(page.getByTestId("inspector-error-replicas")).toHaveText(msg);
  await expect(svc(page).getByTestId("node-replicas")).toHaveText("×3");
  await expect(page.getByTestId("inspector-replicas")).toHaveValue("3");
  for (const bad of ["1.5", "", "1e3", "0x10", "-"]) {
    await page.getByTestId("inspector-replicas").fill("2");
    await page.getByTestId("inspector-replicas").fill(bad);
    await page.getByTestId("inspector-replicas").press("Enter");
    await expect(page.getByTestId("inspector-error-replicas")).toHaveText(msg);
    await expect(page.getByTestId("inspector-replicas")).toHaveValue("3");
  }
  await page.getByTestId("inspector-rps").fill("1e3");
  await page.getByTestId("inspector-rps").press("Enter");
  await expect(page.getByTestId("inspector-error-rps")).toHaveText("Enter a number of 0 or more, or leave blank");
});

test("note inspector edits text; empty hints", async ({ page }) => {
  await expect(page.getByTestId("inspector-empty")).toHaveText("Select a component or connection to inspect");
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "note", c);
  const note = page.locator("[data-testid=node][data-kind=note]");
  await note.click();
  await expect(page.getByTestId("inspector-label")).toHaveCount(0);
  await page.getByTestId("inspector-text").fill("remember the cache");
  await page.getByTestId("inspector-text").blur();
  await expect(note).toContainText("remember the cache");
  await dragToCanvas(page, "group", { x: c.x - 250, y: c.y - 150 });
  await page.locator("[data-testid=node][data-kind=group]").getByTestId("node-label").click();
  await page.keyboard.down("Control");
  await note.click();
  await page.keyboard.up("Control");
  await expect(page.getByTestId("inspector-empty")).toHaveText("Select a single item to inspect");
});

test("inspector edits the label and deletes the node", async ({ page }) => {
  await dropMicroservice(page);
  await svc(page).getByTestId("node-label").click();
  await page.getByTestId("inspector-label").fill("billing");
  await page.getByTestId("inspector-label").press("Enter");
  await expect(svc(page).getByTestId("node-label")).toHaveText("billing");
  await page.getByTestId("inspector-delete").click();
  await expect(svc(page)).toHaveCount(0);
});

test("connect and switch edge kind", async ({ page }) => {
  await connectGatewayToPostgres(page);
  const edge = page.locator("[data-testid=edge][data-edge-kind=traffic]");
  await expect(edge).toHaveCount(1);
  await edge.locator("path.wl-edge-path").click({ force: true });
  await page.getByTestId("edge-inspector-kind").selectOption({ label: "Replication" });
  await expect(page.locator("[data-testid=edge][data-edge-kind=replication]")).toHaveCount(1);
  await page.getByTestId("edge-inspector-label").fill("async");
  await page.getByTestId("edge-inspector-label").press("Enter");
  await expect(page.getByTestId("edge-label")).toHaveText("async");
  await page.getByTestId("inspector-delete").click();
  await expect(page.getByTestId("edge")).toHaveCount(0);
});

test("delete key removes node and its edges", async ({ page }) => {
  const { gw } = await connectGatewayToPostgres(page);
  await gw.getByTestId("node-label").click();
  await page.keyboard.press("Delete");
  await expect(gw).toHaveCount(0);
  await expect(page.getByTestId("edge")).toHaveCount(0);
});
