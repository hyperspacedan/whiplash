import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { twoClients } from "./helpers";

const fixture = (n: string) => path.join(__dirname, "fixtures", n);
const nodesOf = (page: Page, kind: string) => page.locator(`[data-testid=node][data-kind="${kind}"]`);
const cards = (page: Page) => page.getByTestId("issue-card");
const card = (page: Page, fp: string) => page.locator(`[data-testid=issue-card][data-fingerprint="${fp}"]`);

const SPOF = "spof:fx-db";
const UNBOUNDED = "unbounded_traffic:fx-db,fx-gw";

async function importGatewayPostgres(page: Page) {
  await page.getByTestId("topbar-import-input").setInputFiles(fixture("gateway-postgres.json"));
  await expect(nodesOf(page, "postgres")).toHaveCount(1);
}

async function expectBothRulesOpen(page: Page) {
  await expect(cards(page)).toHaveCount(2);
  for (const fp of [SPOF, UNBOUNDED]) {
    await expect(card(page, fp)).toHaveAttribute("data-status", "open");
    await expect(card(page, fp)).toHaveAttribute("data-sources", "rule");
  }
  await expect(card(page, SPOF)).toHaveAttribute("data-severity", "high");
  await expect(page.getByTestId("critique-open-count")).toHaveText("2");
}

async function openClosedSection(page: Page) {
  const toggle = page.getByTestId("critique-closed-toggle");
  await expect(toggle).toBeVisible();
  // A card leaving the open list stays in flow as an exit ghost; when it unmounts the toggle jumps
  // up and the freshly opened closed card lands under the resting pointer (a real hover). Click
  // only once the layout has settled.
  await expect(page.getByTestId("issue-card-exiting")).toHaveCount(0);
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

test("live rules flag gateway→postgres for both clients without running critique", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    await expect(a.getByTestId("critique-panel")).toBeVisible();
    await importGatewayPostgres(a);
    for (const page of [a, b]) {
      await expectBothRulesOpen(page);
      await expect(nodesOf(page, "apiGateway")).toHaveAttribute("data-flag", "open");
      await expect(nodesOf(page, "postgres")).toHaveAttribute("data-flag", "open");
      await expect(page.getByTestId("edge")).toHaveAttribute("data-flag", "open");
    }
  } finally {
    await close();
  }
});

test("hovering a card highlights its nodes", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    await importGatewayPostgres(a);
    await expectBothRulesOpen(b);
    await card(a, UNBOUNDED).hover();
    await expect(nodesOf(a, "apiGateway")).toHaveAttribute("data-flag", "hover");
    await expect(nodesOf(a, "postgres")).toHaveAttribute("data-flag", "hover");
    await expect(a.getByTestId("edge")).toHaveAttribute("data-flag", "hover");
    // Hover is this tab's UI state only.
    await expect(nodesOf(b, "apiGateway")).toHaveAttribute("data-flag", "open");
    await expect(nodesOf(b, "postgres")).toHaveAttribute("data-flag", "open");
    // Leaving the card drops the highlight back to the open ring.
    await a.getByTestId("top-bar").hover();
    await expect(nodesOf(a, "apiGateway")).toHaveAttribute("data-flag", "open");
  } finally {
    await close();
  }
});

test("Fix inserts Redis between them, resolves for both, Ctrl+Z reopens", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    await importGatewayPostgres(a);
    await expectBothRulesOpen(b);
    await card(a, UNBOUNDED).getByTestId("issue-fix").click();
    for (const page of [a, b]) {
      await expect(nodesOf(page, "redis")).toHaveCount(1);
      await openClosedSection(page);
      await expect(card(page, UNBOUNDED)).toHaveAttribute("data-status", "resolved");
    }

    await a.locator(".react-flow__pane").click({ position: { x: 8, y: 8 } });
    await a.keyboard.press("Control+z");
    for (const page of [a, b]) {
      await expect(nodesOf(page, "redis")).toHaveCount(0);
      await expect(card(page, UNBOUNDED)).toHaveAttribute("data-status", "open");
    }
  } finally {
    await close();
  }
});

test("dismiss syncs and reopen restores", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    await importGatewayPostgres(a);
    await expectBothRulesOpen(a);
    await expectBothRulesOpen(b);
    await card(b, UNBOUNDED).getByTestId("issue-dismiss").click();
    // Park b's pointer off the panel: a card re-entering under a resting cursor is really hovered.
    await b.getByTestId("top-bar").hover();

    await openClosedSection(a);
    const closed = a.getByTestId("critique-closed").locator(`[data-testid=issue-card][data-fingerprint="${UNBOUNDED}"]`);
    await expect(closed).toHaveAttribute("data-status", "dismissed");
    await expect(a.getByTestId("critique-open-count")).toHaveText("1");
    // A dismissed issue no longer flags the gateway (only the unbounded issue covers it).
    await expect(nodesOf(a, "apiGateway")).toHaveAttribute("data-flag", "none");

    await closed.getByTestId("issue-reopen").click();
    await expect(card(b, UNBOUNDED)).toHaveAttribute("data-status", "open");
    await expect(card(a, UNBOUNDED)).toHaveAttribute("data-status", "open");
    await expect(nodesOf(b, "apiGateway")).toHaveAttribute("data-flag", "open");
  } finally {
    await close();
  }
});

test("stale fix on an open card is disabled with a re-run hint", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    // Two parallel gateway→postgres edges: deleting one keeps the unbounded issue open.
    await a.getByTestId("topbar-import-input").setInputFiles(fixture("gateway-postgres-twin-edges.json"));
    await expect(a.getByTestId("edge")).toHaveCount(2);
    await expect(card(b, UNBOUNDED)).toHaveAttribute("data-status", "open");
    // The mock (server default under e2e) adds the AI source; its fix splits both edges and, now that
    // the issue is not rule-only, the reconciler keeps that fix instead of re-deriving it.
    await a.getByTestId("run-critique").click();
    await expect(card(a, UNBOUNDED)).toHaveAttribute("data-sources", "ai rule");
    await expect(card(b, UNBOUNDED)).toHaveAttribute("data-sources", "ai rule");
    await expect(card(a, UNBOUNDED).getByTestId("issue-fix")).toBeEnabled();

    await b.getByTestId("edge").first().locator("path.wl-edge-path").click({ force: true });
    await b.keyboard.press("Delete");
    await expect(b.getByTestId("edge")).toHaveCount(1);
    await expect(a.getByTestId("edge")).toHaveCount(1);

    const stale = card(a, UNBOUNDED);
    await expect(stale).toHaveAttribute("data-status", "open");
    await expect(stale.getByTestId("issue-fix-stale")).toHaveText("Board changed — re-run critique");
    await expect(stale.getByTestId("issue-fix")).toBeDisabled();
  } finally {
    await close();
  }
});

test("a double click on Fix adds exactly one replica; the resolved card offers no enabled Fix", async ({ browser }) => {
  const { a, b, close } = await twoClients(browser);
  try {
    await importGatewayPostgres(a);
    await expectBothRulesOpen(b);
    await card(a, SPOF).getByTestId("issue-fix").dblclick();
    for (const page of [a, b]) {
      await expect(nodesOf(page, "postgres")).toHaveCount(2);
      await openClosedSection(page);
      await expect(card(page, SPOF)).toHaveAttribute("data-status", "resolved");
      await expect(card(page, SPOF).getByTestId("issue-fix")).toBeDisabled();
      await expect(card(page, SPOF).getByTestId("issue-fix-stale")).toHaveCount(0);
    }
    await expect(nodesOf(a, "postgres")).toHaveCount(2);
  } finally {
    await close();
  }
});

test("run critique in rules-only mode refreshes and toasts", async ({ browser }) => {
  const { a, close } = await twoClients(browser);
  try {
    await importGatewayPostgres(a);
    await expectBothRulesOpen(a);
    // The mock is the server default under e2e: choose Rules only, which never touches the network.
    let critiqueCalls = 0;
    a.on("request", (r) => {
      if (r.url().includes("/api/critique")) critiqueCalls++;
    });
    await a.getByTestId("critic-settings-open").click();
    await a.getByTestId("settings-provider-rules").check();
    await a.getByTestId("settings-save").click();
    await expect(a.getByTestId("settings-dialog")).toHaveCount(0);
    // Record every text the live region shows, to prove a repeated outcome is re-announced.
    await a.getByTestId("critique-announce").evaluate((el) => {
      const seen: string[] = [];
      (window as unknown as { __announced: string[] }).__announced = seen;
      new MutationObserver(() => seen.push(el.textContent ?? "")).observe(el, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
    const announced = () => a.evaluate(() => (window as unknown as { __announced: string[] }).__announced);

    await a.getByTestId("run-critique").click();
    await expect(a.getByTestId("toast")).toHaveText("Rules checked: 2 open issues");
    expect(critiqueCalls).toBe(0);
    await expectBothRulesOpen(a);
    await expect(a.getByTestId("critique-announce")).toHaveText("0 new issues");

    // The same outcome again: the region is cleared at the start of the run, then set again.
    await expect(a.getByTestId("run-critique")).toHaveAttribute("aria-busy", "false");
    await a.getByTestId("run-critique").click();
    // (The first run's clear is a no-op: the region starts empty.)
    await expect.poll(announced).toEqual(["0 new issues", "", "0 new issues"]);
    expect(critiqueCalls).toBe(0);
  } finally {
    await close();
  }
});
