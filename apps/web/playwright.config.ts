import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const reuseExistingServer = !process.env.CI;
// The repo root (this config lives in apps/web), so the `-w` workspace paths resolve.
const repoRoot = path.resolve(__dirname, "../..");

export default defineConfig({
  testDir: "e2e",
  use: { baseURL: "http://localhost:3100" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Both serve production builds: run `npm run build` (all workspaces) before `npm run e2e`.
  webServer: [
    {
      command: "npm run start -w apps/ws-server",
      cwd: repoRoot,
      env: { WS_PORT: "1334" },
      url: "http://localhost:1334/health",
      reuseExistingServer,
    },
    {
      command: "npm run start -w apps/web -- -p 3100",
      cwd: repoRoot,
      // The mock is the server default under test (design §4.4); the delay lets e2e see the spinner.
      env: { WS_URL: "ws://localhost:1334", CRITIC_PROVIDER: "mock", CRITIC_MOCK_DELAY_MS: "400" },
      url: "http://localhost:3100",
      reuseExistingServer,
    },
  ],
});
