import { defineConfig, devices } from "@playwright/test";
import { BASE_URL, COMPOSE_ARGS, COMPOSE_ENV, DEPLOYED, REPO_ROOT, WS_URL } from "./e2e/deploy/target";

/*
 * `npm run e2e:deploy`: the deploy-stack smoke suite (design §10). Locally it builds the
 * ws-server image and starts it with Postgres from docker-compose.yml (profile `deploy`), and
 * serves this app's production build on 3102 against it: run `npm run build` first.
 * With E2E_BASE_URL (and E2E_WS_URL) set it starts nothing and targets that deployment.
 */

const reuseExistingServer = !process.env.CI;

export default defineConfig({
  testDir: "e2e/deploy",
  // A sleeping deployment can take a minute to wake.
  timeout: 120_000,
  expect: { timeout: DEPLOYED ? 90_000 : 15_000 },
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: BASE_URL,
    // Seed "tour seen" so the first-visit tour stays out of the way.
    storageState: {
      cookies: [],
      origins: [{ origin: new URL(BASE_URL).origin, localStorage: [{ name: "whiplash:tour", value: "done-v1" }] }],
    },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  globalTeardown: "./e2e/deploy/global-teardown.ts",
  webServer: DEPLOYED
    ? undefined
    : [
        {
          command: `docker compose ${COMPOSE_ARGS.join(" ")} up --build postgres ws-server`,
          cwd: REPO_ROOT,
          env: COMPOSE_ENV,
          url: `${WS_URL.replace(/^ws/, "http")}/health`,
          // The first run builds the image.
          timeout: 300_000,
          reuseExistingServer,
        },
        {
          command: "npm run start -w apps/web -- -p 3102",
          cwd: REPO_ROOT,
          env: { WS_URL },
          url: BASE_URL,
          reuseExistingServer,
        },
      ],
});
