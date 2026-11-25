import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { centre, dragToCanvas, newRoom, openRoom } from "../helpers";
import { COMPOSE_ARGS, DEPLOYED, REPO_ROOT, WS_URL } from "./target";

/*
 * Design §10 deploy-stack: the web app (`next start` on 3102, or E2E_BASE_URL) against the
 * ws-server Docker image behind Postgres and an origin allowlist (or the real E2E_WS_URL).
 * Serial: the health check runs first, so a sleeping deployment is woken before the boards.
 */

test.describe.configure({ mode: "serial" });

const nodesOf = (page: Page, kind: string) => page.locator(`[data-testid=node][data-kind="${kind}"]`);
const healthUrl = `${WS_URL.replace(/^ws/, "http")}/health`;

test("the ws-server's /health reports Postgres persistence", async ({ request }) => {
  // A sleeping deployment takes about a minute to answer its first request.
  const res = await request.get(healthUrl, { timeout: 90_000 });
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({ ok: true, persistence: "postgres" });
});

test("a component added in one page syncs to another and survives a reload", async ({ browser }) => {
  const room = newRoom();
  const a = await openRoom(browser, room);
  const b = await openRoom(browser, room);
  try {
    const c = await centre(a.page.locator(".react-flow"));
    await dragToCanvas(a.page, "apiGateway", { x: c.x, y: c.y });
    await expect(nodesOf(a.page, "apiGateway")).toHaveCount(1);
    await expect(nodesOf(b.page, "apiGateway")).toHaveCount(1);

    await Promise.all([a.page.reload(), b.page.reload()]);
    for (const page of [a.page, b.page]) {
      await expect(page.getByTestId("topbar-connection")).toHaveAttribute("data-status", "connected");
      await expect(nodesOf(page, "apiGateway")).toHaveCount(1);
    }
  } finally {
    await Promise.all([a.context.close(), b.context.close()]);
  }

  // Locally, prove the room reached Postgres: the last client leaving schedules a save.
  if (!DEPLOYED) {
    await expect
      .poll(
        () =>
          execFileSync("docker", ["compose", ...COMPOSE_ARGS, "logs", "ws-server"], {
            cwd: REPO_ROOT,
            encoding: "utf8",
          }),
        { timeout: 30_000 },
      )
      .toContain(`saved room ${room} (`);
  }
});

test("a socket from an origin outside ALLOWED_ORIGINS is closed with 4403", async ({ page }) => {
  // Locally the app's own server on another host name; deployed, a routed stand-in page.
  let foreign = "http://127.0.0.1:3102/";
  if (DEPLOYED) {
    foreign = "http://foreign-origin.test/";
    await page.route(foreign, (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><title>foreign</title>" }),
    );
  }
  await page.goto(foreign);
  const code = await page.evaluate(
    (url) =>
      new Promise<number>((resolve) => {
        const ws = new WebSocket(url);
        ws.onclose = (e) => resolve(e.code);
      }),
    `${WS_URL}/room`,
  );
  expect(code).toBe(4403);
});
