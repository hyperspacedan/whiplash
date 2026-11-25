import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import pg from "pg";
import { describeDbError } from "./dbError.js";
import { acquireDirLock, DirLockedError } from "./lock.js";
import { redactError, redactSecrets } from "./redact.js";
import { boards } from "./schema.js";

export interface BoardStore {
  load(roomId: string): Promise<Uint8Array | null>;
  save(roomId: string, state: Uint8Array): Promise<void>; // upsert, sets updated_at
  close(): Promise<void>;
}

export type OpenStoreResult =
  | { ok: true; store: BoardStore; kind: "postgres" | "pglite" }
  // reason already redacted; code "locked": another live process holds the PGlite dir
  | { ok: false; reason: string; code?: "locked" };

// src/persistence/ and dist/persistence/ are both two levels below the package root.
const PACKAGE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const MIGRATIONS_FOLDER = path.join(PACKAGE_ROOT, "drizzle");

/** Empty or unset means the default under the package root; a relative path resolves against cwd. */
export function resolveDataDir(dir: string | undefined): string {
  if (!dir) return path.join(PACKAGE_ROOT, ".data", "pglite");
  return path.resolve(process.cwd(), dir);
}

type Db = PgDatabase<PgQueryResultHKT>;

/** Load and save errors are rethrown with these secrets redacted, so callers can log them. */
export class DrizzleStore implements BoardStore {
  constructor(
    private readonly db: Db,
    private readonly onClose: () => Promise<void>,
    private readonly secrets: (string | undefined)[] = [],
  ) {}

  async load(roomId: string): Promise<Uint8Array | null> {
    try {
      const rows = await this.db
        .select({ state: boards.state })
        .from(boards)
        .where(eq(boards.roomId, roomId));
      return rows[0]?.state ?? null;
    } catch (err) {
      throw redactError(err, this.secrets);
    }
  }

  async save(roomId: string, state: Uint8Array): Promise<void> {
    try {
      await this.db
        .insert(boards)
        .values({ roomId, state })
        .onConflictDoUpdate({
          target: boards.roomId,
          set: { state, updatedAt: sql`now()` },
        });
    } catch (err) {
      throw redactError(err, this.secrets);
    }
  }

  async close(): Promise<void> {
    await this.onClose();
  }

  /** Test-only; deliberately not on BoardStore. */
  async rowTimes(
    roomId: string,
  ): Promise<{ createdAt: Date; updatedAt: Date } | null> {
    const rows = await this.db
      .select({ createdAt: boards.createdAt, updatedAt: boards.updatedAt })
      .from(boards)
      .where(eq(boards.roomId, roomId));
    return rows[0] ?? null;
  }
}

/** The pool's idle-client errors are logged at most this often. */
const POOL_ERROR_LOG_INTERVAL_MS = 60_000;
/** Longest error reason written to the log. */
const MAX_REASON_LENGTH = 200;

async function openPostgres(
  url: string,
  log: (line: string) => void,
): Promise<DrizzleStore> {
  const pool = new pg.Pool({
    connectionString: url,
    // Neon allows few direct connections.
    max: 5,
    connectionTimeoutMillis: 5000,
    // Server-side: Postgres cancels a statement running longer than this.
    statement_timeout: 10_000,
    // Client-side: a query on a half-open connection fails instead of
    // hanging save(), load() and pool.end() forever.
    query_timeout: 15_000,
  });
  // An idle-client error (e.g. Neon suspending an idle compute) must not
  // crash the process; it is expected, so it is logged at most once a minute.
  let lastLoggedAt = -Infinity;
  pool.on("error", (err) => {
    const now = Date.now();
    if (now - lastLoggedAt < POOL_ERROR_LOG_INTERVAL_MS) return;
    lastLoggedAt = now;
    const reason = redactSecrets(describeDbError(err), [url]);
    log(
      `ws-server: postgres idle client error: ${reason.replace(/\s+/g, " ").slice(0, MAX_REASON_LENGTH)}`,
    );
  });
  try {
    const db = drizzlePg({ client: pool });
    await migratePg(db, { migrationsFolder: MIGRATIONS_FOLDER });
    return new DrizzleStore(db, () => pool.end(), [url]);
  } catch (err) {
    await pool.end().catch(() => {});
    throw err;
  }
}

async function openPglite(dir: string): Promise<DrizzleStore> {
  fs.mkdirSync(dir, { recursive: true });
  const lock = acquireDirLock(dir);
  let client: PGlite | undefined;
  try {
    client = new PGlite(dir);
    await client.waitReady;
    const db = drizzlePglite({ client });
    await migratePglite(db, { migrationsFolder: MIGRATIONS_FOLDER });
    const opened = client;
    return new DrizzleStore(db, async () => {
      try {
        await opened.close();
      } finally {
        lock.release();
      }
    });
  } catch (err) {
    await client?.close().catch(() => {});
    lock.release();
    throw err;
  }
}

/**
 * Never throws: any failure becomes `{ ok: false, reason }` with secrets
 * redacted. `log` receives the Postgres pool's (redacted) error lines.
 */
export async function openStore(
  env: {
    DATABASE_URL?: string;
    WHIPLASH_DATA_DIR?: string;
  },
  { log = (line) => console.warn(line) }: { log?: (line: string) => void } = {},
): Promise<OpenStoreResult> {
  const url = env.DATABASE_URL || undefined; // empty string means unset
  try {
    if (url) {
      return { ok: true, store: await openPostgres(url, log), kind: "postgres" };
    }
    const store = await openPglite(resolveDataDir(env.WHIPLASH_DATA_DIR));
    return { ok: true, store, kind: "pglite" };
  } catch (err) {
    const reason = redactSecrets(describeDbError(err), [url]);
    if (err instanceof DirLockedError) return { ok: false, reason, code: "locked" };
    return { ok: false, reason };
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** In-memory test double with injectable failures and delays. */
export class MemoryStore implements BoardStore {
  rows = new Map<string, Uint8Array>();
  failLoad?: Error;
  failSave?: Error;
  loadDelayMs?: number;
  saveDelayMs?: number;
  /** When set, replaces the default load behaviour, so a test can control each call. */
  loadHook?: (roomId: string) => Promise<Uint8Array | null>;

  async load(roomId: string): Promise<Uint8Array | null> {
    if (this.loadHook) return this.loadHook(roomId);
    if (this.loadDelayMs) await sleep(this.loadDelayMs);
    if (this.failLoad) throw this.failLoad;
    return this.rows.get(roomId) ?? null;
  }

  /** Saves started and not yet settled. */
  savesInFlight = 0;

  async save(roomId: string, state: Uint8Array): Promise<void> {
    this.savesInFlight++;
    try {
      if (this.saveDelayMs) await sleep(this.saveDelayMs);
      if (this.failSave) throw this.failSave;
      this.rows.set(roomId, state.slice());
    } finally {
      this.savesInFlight--;
    }
  }

  async close(): Promise<void> {}
}
