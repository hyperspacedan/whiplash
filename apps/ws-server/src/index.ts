import { openStore, resolveDataDir } from "./persistence/store.js";
import { invalidOriginEntries, parseAllowedOrigins } from "./admission.js";
import { readLimits } from "./limits.js";
import { resolvePort } from "./port.js";
import { createWsServer } from "./server.js";

const port = resolvePort(process.env);
if (port === null) {
  console.error(`Invalid port: WS_PORT=${process.env.WS_PORT ?? ""} PORT=${process.env.PORT ?? ""}`);
  process.exit(1);
}

/** A positive integer from the environment, or undefined for the default. */
function positiveInt(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

// Every line goes to stdout, so one stream carries saves and shutdown.
const log = (line: string) => console.log(line);

const opened = await openStore(process.env, { log });
if (!opened.ok && opened.code === "locked") {
  // Running unpersisted beside the holder would quietly save nothing; refuse instead.
  console.error(
    `another ws-server is using ${resolveDataDir(process.env.WHIPLASH_DATA_DIR)}; stop it or set WHIPLASH_DATA_DIR`,
  );
  process.exit(1);
}
if (opened.ok) {
  // Never the URL: it may carry credentials.
  log(
    opened.kind === "postgres"
      ? "persistence: postgres"
      : `persistence: pglite at ${resolveDataDir(process.env.WHIPLASH_DATA_DIR)}`,
  );
} else {
  // The reason is already redacted by openStore; kept to one line.
  log(`PERSISTENCE DISABLED: ${opened.reason.replace(/\s+/g, " ").trim()}`);
}

const allowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);
if (allowedOrigins === null && process.env.NODE_ENV === "production") {
  log("ALLOWED_ORIGINS is unset: any site can connect");
}
for (const entry of invalidOriginEntries(process.env.ALLOWED_ORIGINS)) {
  log(`ALLOWED_ORIGINS: ignoring ${JSON.stringify(entry)}, not an http(s) URL`);
}
if (allowedOrigins !== null) {
  // Origins are public, so the list is safe to log; it shows what incoming Origin headers must equal.
  log(`allowed origins: ${allowedOrigins.length > 0 ? allowedOrigins.join(", ") : "(none: every site is refused)"}`);
}

const server = await createWsServer({
  port,
  log,
  limits: readLimits(process.env, log),
  allowedOrigins,
  env: process.env,
  persistence: opened.ok ? opened.kind : "disabled",
  store: opened.ok ? opened.store : null,
  saveDebounceMs: positiveInt(process.env.WS_SAVE_DEBOUNCE_MS),
  saveMaxWaitMs: positiveInt(process.env.WS_SAVE_MAX_WAIT_MS),
});
log(`ws-server listening on ${server.port}`);

let signals = 0;
function onSignal(): void {
  signals++;
  if (signals >= 3) process.exit(1);
  // A second signal skips the close grace; the flush still runs to its deadline.
  void server.close({ fast: signals === 2 }).then(() => process.exit(0));
}

process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);
