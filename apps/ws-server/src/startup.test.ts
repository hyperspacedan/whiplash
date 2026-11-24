import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmpDirs: string[] = [];

afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** Runs src/index.ts until it exits or the timeout passes, then kills it. */
function runServer(
  env: Record<string, string>,
  timeoutMs = 10_000,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
      cwd: PACKAGE_ROOT,
      env: { ...process.env, DATABASE_URL: "", WS_PORT: "0", ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", reject);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

describe("ws-server startup", () => {
  it("refuses to start when another live process holds the data dir", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "whiplash-startup-"));
    tmpDirs.push(dir);
    // This test process is alive and is not the child, so the lock is held.
    fs.writeFileSync(path.join(dir, "whiplash.lock"), String(process.pid));

    const { code, stdout, stderr } = await runServer({ WHIPLASH_DATA_DIR: dir });

    expect(code).not.toBe(0);
    expect(code).not.toBeNull();
    expect(stderr).toContain(
      `another ws-server is using ${dir}; stop it or set WHIPLASH_DATA_DIR`,
    );
    expect(stdout).not.toContain("listening");
  }, 15_000);
});
