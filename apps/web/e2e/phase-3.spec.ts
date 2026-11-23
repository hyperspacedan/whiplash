import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseTopology } from "../src/domain/topology";
import { twoClients } from "./helpers";

/*
 * Spec §5.12.3 Phase 3 scenario, with the mock as the server default (playwright.config.ts sets
 * CRITIC_PROVIDER=mock and CRITIC_MOCK_DELAY_MS=400): no settings are opened.
 */

const fixture = (n: string) => path.join(__dirname, "fixtures", n);
const nodesOf = (page: Page, kind: string) => page.locator(`[data-testid=node][data-kind="${kind}"]`);
const card = (page: Page, fp: string) => page.locator(`[data-testid=issue-card][data-fingerprint="${fp}"]`);
const observability = (page: Page) => page.locator('[data-testid=issue-card][data-fingerprint^="observability:"]');

const SPOF = "spof:fx-db";
const UNBOUNDED = "unbounded_traffic:fx-db,fx-gw";

async function importGatewayPostgres(page: Page) {
  await page.getByTestId("topbar-import-input").setInputFiles(fixture("gateway-postgres.json"));
  await expect(nodesOf(page, "postgres")).toHaveCount(1);
}

async function exportTopology(page: Page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("topbar-export").click()]);
  const parsed = parseTopology(JSON.parse(readFileSync((await download.path())!, "utf8")));
  if (!parsed.ok) throw new Error(`export is not a valid topology: ${parsed.error}`);
  return parsed.topology;
}

async function openClosedSection(page: Page) {
  const toggle = page.getByTestId("critique-closed-toggle");
  await expect(toggle).toBeVisible();
  // Let a leaving card's exit ghost unmount first, so the toggle is clicked where it will stay.
  await expect(page.getByTestId("issue-card-exiting")).toHaveCount(0);
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

test("run critique with the mock: AI and rule issues in both clients, Fix inserts Redis for both", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    await importGatewayPostgres(a);
    // Live rules first: the spof and unbounded cards are already open, so only observability is new.
    await expect(card(a, UNBOUNDED)).toHaveAttribute("data-sources", "rule");
    await a.getByTestId("run-critique").click();

    for (const page of [a, b]) {
      await expect(card(page, UNBOUNDED)).toHaveAttribute("data-status", "open");
      await expect(card(page, UNBOUNDED)).toHaveAttribute("data-sources", "ai rule");
      await expect(card(page, SPOF)).toHaveAttribute("data-status", "open");
      await expect(card(page, SPOF)).toHaveAttribute("data-sources", "rule");
      await expect(observability(page)).toHaveAttribute("data-status", "open");
      await expect(observability(page)).toHaveAttribute("data-sources", "ai");
      await expect(nodesOf(page, "apiGateway")).toHaveAttribute("data-flag", "open");
      await expect(nodesOf(page, "postgres")).toHaveAttribute("data-flag", "open");
    }
    await expect(a.getByTestId("toast")).toHaveText("Reviewed by mock: 3 open issues");
    await expect(a.getByTestId("critique-announce")).toHaveText("1 new issue");

    await card(a, UNBOUNDED).getByTestId("issue-fix").click();
    for (const page of [a, b]) {
      await expect(nodesOf(page, "redis")).toHaveCount(1);
      await openClosedSection(page);
      await expect(card(page, UNBOUNDED)).toHaveAttribute("data-status", "resolved");
    }

    const t = await exportTopology(a);
    const redis = t.nodes.find((n) => n.kind === "redis");
    expect(redis).toBeDefined();
    expect(t.edges.find((e) => e.id === "fx-e1")).toBeUndefined();
    const hops = t.edges.map((e) => `${e.source}→${e.target}:${e.kind}`).sort();
    expect(hops).toEqual([`fx-gw→${redis!.id}:traffic`, `${redis!.id}→fx-db:traffic`].sort());
  } finally {
    await close();
  }
});

test("run button is busy while running", async ({ browser }) => {
  const { a, close } = await twoClients(browser);
  try {
    await importGatewayPostgres(a);
    const run = a.getByTestId("run-critique");
    await expect(run).toHaveAttribute("aria-busy", "false");
    await run.click();
    await expect(run).toHaveAttribute("aria-busy", "true");
    await expect(run.getByTestId("run-critique-spinner")).toBeVisible();
    // A second click while running is ignored (the mock answers once, after 400 ms).
    await run.click();
    await expect(observability(a)).toHaveAttribute("data-status", "open");
    await expect(run).toHaveAttribute("aria-busy", "false");
    await expect(run.getByTestId("run-critique-spinner")).toHaveCount(0);
    await expect(a.getByTestId("toast")).toHaveCount(1);
  } finally {
    await close();
  }
});
