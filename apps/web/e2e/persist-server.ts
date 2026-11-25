import { spawn } from "node:child_process";
import path from "node:path";

/*
 * A ws-server the persistence specs start and stop themselves (design §3.8 E2E 1–2): the
 * compiled `dist/index.js` on port 1335 (or `port`) with short save timers, so a test can wait
 * for the debounced save on stdout. Run `npm run build` first.
 */

export const PERSIST_WS_PORT = 1335;
const repoRoot = path.resolve(__dirname, "../../..");
const entry = path.join(repoRoot, "apps/ws-server/dist/index.js");

export type PersistServer = {
  /** Stop the server (SIGTERM: a clean shutdown with its flush) and resolve with its full stdout. */
  stop(signal?: "SIGTERM"): Promise<string>;
  /** Resolve once a stdout line matches `re`; reject after `timeoutMs`. */
  waitForLog(re: RegExp, timeoutMs?: number): Promise<void>;
  /** Everything logged to stdout so far. */
  output(): string;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function startPersistServer(opts: { dataDir: string; port?: number }): Promise<PersistServer> {
  const port = opts.port ?? PERSIST_WS_PORT;
  const healthUrl = `http://localhost:${port}/health`;
  // CI points DATABASE_URL at Postgres; otherwise the spec's own PGlite dir (and never a blank URL).
  const databaseUrl = process.env.DATABASE_URL || "";
  const child = spawn(process.execPath, [entry], {
    cwd: repoRoot,
    env: {
      ...process.env,
      WS_PORT: String(port),
      WS_SAVE_DEBOUNCE_MS: "500",
      WS_SAVE_MAX_WAIT_MS: "2000",
      // Every spec connects from localhost; lift the per-IP and room caps.
      WS_MAX_CONNS_PER_IP: "1000",
      WS_MAX_ROOMS: "10000",
      WS_MAX_NEW_ROOMS_PER_IP_PER_MIN: "100000",
      WS_MAX_ROOMS_PER_IP: "10000",
      DATABASE_URL: databaseUrl,
      ...(databaseUrl ? {} : { WHIPLASH_DATA_DIR: opts.dataDir }),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (s: string) => (stdout += s));
  child.stderr.setEncoding("utf8").on("data", (s: string) => (stderr += s));
  // 'close', not 'exit': it fires once stdio has drained, so the last shutdown line is in `stdout`.
  const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
  let running = true;
  // A worker that dies hard must not leave the port or the PGlite lock held.
  const killOnExit = () => child.kill("SIGKILL");
  process.once("exit", killOnExit);
  void exited.then(() => {
    running = false;
    process.off("exit", killOnExit);
  });

  const describe = () => `stdout:\n${stdout}\nstderr:\n${stderr}`;

  async function stop(signal: "SIGTERM" = "SIGTERM"): Promise<string> {
    if (running) {
      child.kill(signal);
      // The flush deadline is 10 s; past that something is stuck, so don't leave it holding the port.
      const killed = await Promise.race([exited.then(() => false), sleep(15_000).then(() => true)]);
      if (killed) {
        child.kill("SIGKILL");
        await exited;
      }
    }
    return stdout;
  }

  async function waitForLog(re: RegExp, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!stdout.split("\n").some((line) => re.test(line))) {
      if (Date.now() > deadline) throw new Error(`no ws-server log matched ${re} in ${timeoutMs} ms\n${describe()}`);
      await sleep(50);
    }
  }

  // Resolve once /health answers and this process says it is listening (so a stray server on the
  // port can't pass for it); fail fast if the process dies (a held port or lock).
  const deadline = Date.now() + 20_000;
  for (;;) {
    if (!running) throw new Error(`ws-server exited before it was healthy\n${describe()}`);
    try {
      if (stdout.includes(`listening on ${port}`) && (await fetch(healthUrl)).ok) break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`ws-server not healthy within 20 s\n${describe()}`);
    }
    await sleep(100);
  }

  return { stop, waitForLog, output: () => stdout };
}
