import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const reuseExistingServer = !process.env.CI;
// The repo root (this config lives in apps/web), so the `-w` workspace paths resolve.
const repoRoot = path.resolve(__dirname, "../..");
// A fresh PGlite dir per run, so e2e never touches the dev data dir or a CI Postgres.
// Kept in the env so worker processes, which reload this config, reuse it.
const e2eDataDir = (process.env.WHIPLASH_E2E_DATA_DIR ??= fs.mkdtempSync(
  path.join(os.tmpdir(), "whiplash-e2e-"),
));

// The mock is the server default under test (design §4.4); the delay lets e2e see the spinner.
const criticEnv = { CRITIC_PROVIDER: "mock", CRITIC_MOCK_DELAY_MS: "400" };

export default defineConfig({
  testDir: "e2e",
  // The Docker-backed deploy-stack suite has its own config (playwright.deploy.config.ts).
  testIgnore: "deploy/**",
  // CI uploads the HTML report when a run fails.
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:3100",
    // Every spec starts as a returning visitor on each web app, so the first-visit tour stays out
    // of the way. Config `use` options apply to `browser.newContext()` too. e2e/tour.spec.ts clears this.
    storageState: {
      cookies: [],
      origins: [3100, 3101, 3103].map((port) => ({
        origin: `http://localhost:${port}`,
        localStorage: [{ name: "whiplash:tour", value: "done-v1" }],
      })),
    },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // All serve production builds: run `npm run build` (all workspaces) before `npm run e2e`.
  webServer: [
    {
      command: "npm run start -w apps/ws-server",
      cwd: repoRoot,
      env: {
        WS_PORT: "1334",
        WHIPLASH_DATA_DIR: e2eDataDir,
        DATABASE_URL: "",
        // Every spec connects from localhost; lift the per-IP and room caps.
        WS_MAX_CONNS_PER_IP: "1000",
        WS_MAX_ROOMS: "10000",
        WS_MAX_NEW_ROOMS_PER_IP_PER_MIN: "100000",
        WS_MAX_ROOMS_PER_IP: "10000",
      },
      url: "http://localhost:1334/health",
      reuseExistingServer,
    },
    {
      command: "npm run start -w apps/web -- -p 3100",
      cwd: repoRoot,
      env: { WS_URL: "ws://localhost:1334", ...criticEnv },
      url: "http://localhost:3100",
      reuseExistingServer,
    },
    {
      // The persistence specs' web app: its ws-server (1335) is started and stopped by the specs
      // themselves (e2e/persist-server.ts), so it need not be up for this one to start.
      command: "npm run start -w apps/web -- -p 3101",
      cwd: repoRoot,
      env: { WS_URL: "ws://localhost:1335", ...criticEnv },
      url: "http://localhost:3101",
      reuseExistingServer,
    },
    {
      // The waking spec's web app, as deployed with a ws-server that sleeps when idle. Its
      // ws-server (1337) is started late by the spec itself, so it is down when the page loads.
      command: "npm run start -w apps/web -- -p 3103",
      cwd: repoRoot,
      env: { WS_URL: "ws://localhost:1337", WS_SERVER_SLEEPS: "true", ...criticEnv },
      url: "http://localhost:3103",
      reuseExistingServer,
    },
  ],
});
