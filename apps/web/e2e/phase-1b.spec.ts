import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { centre, dragToCanvas, newBoard } from "./helpers";

const fixture = (n: string) => path.join(__dirname, "fixtures", n);
const nodes = (page: Page) => page.getByTestId("node");

test.beforeEach(async ({ page }) => {
  await newBoard(page);
  await expect(page.locator(".react-flow")).toBeVisible();
});

/** Draw one rectangle then one pen stroke in the open dialog's pad. */
async function drawRectAndPen(page: Page) {
  const box = (await page.getByTestId("pad-canvas").boundingBox())!;
  const at = (fx: number, fy: number) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
  await page.getByTestId("pad-tool-rect").click();
  await page.mouse.move(at(0.2, 0.2).x, at(0.2, 0.2).y);
  await page.mouse.down();
  await page.mouse.move(at(0.7, 0.6).x, at(0.7, 0.6).y, { steps: 6 });
  await page.mouse.up();
  await page.getByTestId("pad-tool-pen").click();
  await page.mouse.move(at(0.3, 0.8).x, at(0.3, 0.8).y);
  await page.mouse.down();
  await page.mouse.move(at(0.5, 0.9).x, at(0.5, 0.9).y, { steps: 6 });
  await page.mouse.move(at(0.8, 0.8).x, at(0.8, 0.8).y, { steps: 6 });
  await page.mouse.up();
}

test("custom component round-trips through export", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "apiGateway", { x: c.x, y: c.y - 140 });

  await page.getByTestId("topbar-custom").click();
  await page.getByTestId("custom-name").fill("Vitess cluster");
  await page.getByTestId("custom-description").fill("Sharded MySQL");
  await page.getByTestId("custom-acts-like").selectOption("database");
  await drawRectAndPen(page);
  await page.getByTestId("custom-save").click();
  await expect(page.getByTestId("custom-dialog")).toHaveCount(0);

  const item = page.locator('[data-testid^="palette-item-custom:"]');
  await expect(item).toHaveCount(1);
  const id = (await item.getAttribute("data-testid"))!.replace("palette-item-custom:", "");
  await dragToCanvas(page, `custom:${id}`, { x: c.x, y: c.y + 120 });

  const gw = page.locator("[data-testid=node][data-kind=apiGateway]");
  const cu = page.locator(`[data-testid=node][data-kind="custom:${id}"]`);
  await expect(cu).toHaveCount(1);
  await gw.hover();
  const from = await centre(gw.locator(".react-flow__handle-bottom"));
  const to = await centre(cu.locator(".react-flow__handle-top"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByTestId("edge")).toHaveCount(1);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("topbar-export").click()]);
  const raw = readFileSync((await download.path())!, "utf8");
  const t = JSON.parse(raw);
  expect(t.componentDefs).toHaveLength(1);
  expect(t.componentDefs[0]).toMatchObject({ id, name: "Vitess cluster", description: "Sharded MySQL", actsLike: "database" });
  expect(t.componentDefs[0].drawing).toHaveLength(2);
  const custom = t.nodes.find((n: { kind: string }) => n.kind === `custom:${id}`);
  expect(custom).toMatchObject({ kind: `custom:${id}`, role: "database" });
  expect(t.edges).toHaveLength(1);
  expect(t.edges[0].kind).toBe("traffic");
  for (const k of ["selected", "measured", "dragging"]) expect(raw).not.toContain(`"${k}"`);
});

test("importing a file with definitions adds the This board item and drawn instances", async ({ page }) => {
  await page.getByTestId("topbar-import-input").setInputFiles(fixture("custom-vitess.json"));
  await expect(page.getByTestId("toast")).toHaveText("Imported 2 components");
  await expect(page.locator('[data-testid^="palette-item-custom:"]')).toHaveCount(1);
  await expect(page.getByTestId("palette-item-custom:fx-vitess")).toContainText("Vitess cluster");
  const inst = page.locator('[data-testid=node][data-kind="custom:fx-vitess"]');
  await expect(inst).toHaveCount(2);
  for (const i of [0, 1]) {
    expect(await inst.nth(i).getByTestId("drawing-svg").locator("path").count()).toBeGreaterThan(0);
  }
});

test("an oversized drawing is rejected and the board is unchanged", async ({ page }) => {
  const c = await centre(page.locator(".react-flow"));
  await dragToCanvas(page, "apiGateway", { x: c.x, y: c.y });
  await expect(nodes(page)).toHaveCount(1);
  await page.getByTestId("topbar-import-input").setInputFiles(fixture("invalid-oversized-drawing.json"));
  const toast = page.getByTestId("toast");
  await expect(toast).toContainText("Import failed");
  await expect(toast).toContainText("componentDefs.0.drawing");
  await expect(nodes(page)).toHaveCount(1);
  await expect(page.locator("[data-testid=node][data-kind=apiGateway]")).toHaveCount(1);
  await expect(page.locator('[data-testid^="palette-item-custom:"]')).toHaveCount(0);
});
