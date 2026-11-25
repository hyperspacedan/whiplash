import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  DrizzleStore,
  MemoryStore,
  openStore,
  resolveDataDir,
  type BoardStore,
} from "./store.js";

const tmpDirs: string[] = [];
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "whiplash-store-"));
  tmpDirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const backends: [string, () => { DATABASE_URL?: string; WHIPLASH_DATA_DIR?: string }][] = [
  ["pglite", () => ({ WHIPLASH_DATA_DIR: tmpDir() })],
];
const pgUrl = process.env.DATABASE_URL;

function contract(name: string, makeEnv: () => { DATABASE_URL?: string; WHIPLASH_DATA_DIR?: string }, enabled: boolean) {
  (enabled ? describe : describe.skip)(`BoardStore (${name})`, () => {
    const env = makeEnv();
    const open = async (): Promise<DrizzleStore> => {
      const r = await openStore(env);
      if (!r.ok) throw new Error(r.reason);
      return r.store as DrizzleStore;
    };
    const room = () => `room-${Math.random().toString(36).slice(2)}`;

    it("returns null for an unknown room", async () => {
      const s = await open();
      expect(await s.load(room())).toBeNull();
      await s.close();
    });

    it("round-trips and overwrites; updated_at advances, created_at does not", async () => {
      const s = await open();
      const id = room();
      await s.save(id, new Uint8Array([1, 2, 3]));
      expect(await s.load(id)).toEqual(new Uint8Array([1, 2, 3]));
      const first = await s.rowTimes(id);
      await sleep(30);
      await s.save(id, new Uint8Array([9]));
      expect(await s.load(id)).toEqual(new Uint8Array([9]));
      const second = await s.rowTimes(id);
      expect(second!.createdAt.getTime()).toBe(first!.createdAt.getTime());
      expect(second!.updatedAt.getTime()).toBeGreaterThan(first!.updatedAt.getTime());
      await s.close();
    });

    it("returns a plain Uint8Array", async () => {
      const s = await open();
      const id = room();
      await s.save(id, new Uint8Array([5]));
      const got = await s.load(id);
      expect(Object.getPrototypeOf(got)).toBe(Uint8Array.prototype);
      await s.close();
    });

    it("round-trips 3 MiB", async () => {
      const s = await open();
      const id = room();
      const big = new Uint8Array(3 * 1024 * 1024);
      for (let i = 0; i < big.length; i++) big[i] = i % 251;
      await s.save(id, big);
      const got = await s.load(id);
      expect(got!.length).toBe(big.length);
      expect(Buffer.compare(got!, big)).toBe(0);
      await s.close();
    });

    it("persists across close and reopen", async () => {
      const id = room();
      const a = await open();
      await a.save(id, new Uint8Array([7, 7]));
      await a.close();
      const b = await open();
      expect(await b.load(id)).toEqual(new Uint8Array([7, 7]));
      await b.close();
    });

    it("round-trips a doc with nodes and critiques", async () => {
      const doc = new Y.Doc();
      doc.getMap("nodes").set("n1", new Y.Map([["label", "API"]]));
      doc.getMap("critiques").set("fp1", new Y.Map([["status", "open"]]));
      const s = await open();
      const id = room();
      await s.save(id, Y.encodeStateAsUpdate(doc));
      const loaded = await s.load(id);
      const fresh = new Y.Doc();
      Y.applyUpdate(fresh, loaded!);
      fresh.getMap("nodes");
      fresh.getMap("critiques");
      expect(fresh.toJSON()).toEqual(doc.toJSON());
      await s.close();
    });
  });
}

for (const [name, makeEnv] of backends) contract(name, makeEnv, true);
contract("postgres", () => ({ DATABASE_URL: pgUrl }), Boolean(pgUrl));

describe("openStore", () => {
  it("fails without leaking the password on an unreachable postgres", async () => {
    const started = Date.now();
    const r = await openStore({ DATABASE_URL: "postgres://u:secretpw@127.0.0.1:1/x" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).not.toContain("secretpw");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("gives postgres queries a client-side and a server-side timeout", async () => {
    let options: pg.PoolConfig | undefined;
    const spy = vi.spyOn(pg, "Pool").mockImplementation(function (config) {
      options = config;
      throw new Error("stop here");
    });
    try {
      const r = await openStore({ DATABASE_URL: "postgres://u:pw@127.0.0.1:1/x" });
      expect(r.ok).toBe(false);
    } finally {
      spy.mockRestore();
    }
    expect(options).toMatchObject({
      max: 5,
      connectionTimeoutMillis: 5000,
      query_timeout: 15_000,
      statement_timeout: 10_000,
    });
  });

  it("reports the underlying cause, not just the wrapper message", async () => {
    const r = await openStore({ DATABASE_URL: "postgres://u:secretpw@127.0.0.1:1/x" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toContain("ECONNREFUSED");
      expect(r.reason).not.toContain("secretpw");
    }
  });

  it("treats an empty DATABASE_URL as unset (pglite)", async () => {
    const r = await openStore({ DATABASE_URL: "", WHIPLASH_DATA_DIR: tmpDir() });
    expect(r.ok && r.kind).toBe("pglite");
    if (r.ok) await r.store.close();
  });

  it("reports a locked data dir instead of throwing", async () => {
    const dir = tmpDir();
    const a = await openStore({ WHIPLASH_DATA_DIR: dir });
    const b = await openStore({ WHIPLASH_DATA_DIR: dir });
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.code).toBe("locked");
    if (a.ok) await a.store.close();
  });

  it("gives other open failures no code", async () => {
    const r = await openStore({ DATABASE_URL: "postgres://u:pw@127.0.0.1:1/x" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBeUndefined();
  });
});

describe("resolveDataDir", () => {
  it("defaults to the ws-server package root, not cwd", () => {
    const d = resolveDataDir(undefined);
    expect(path.isAbsolute(d)).toBe(true);
    expect(d.endsWith(path.join("apps", "ws-server", ".data", "pglite"))).toBe(true);
    expect(resolveDataDir("")).toBe(d);
  });
  it("resolves a relative override against cwd", () => {
    expect(resolveDataDir("rel/dir")).toBe(path.resolve(process.cwd(), "rel/dir"));
  });
});

describe("MemoryStore", () => {
  it("stores, fails and delays on request", async () => {
    const m: BoardStore = new MemoryStore();
    expect(await m.load("a")).toBeNull();
    await m.save("a", new Uint8Array([1]));
    expect(await m.load("a")).toEqual(new Uint8Array([1]));
    const f = new MemoryStore();
    f.failLoad = new Error("boom");
    await expect(f.load("a")).rejects.toThrow("boom");
    f.failSave = new Error("nope");
    await expect(f.save("a", new Uint8Array())).rejects.toThrow("nope");
    const d = new MemoryStore();
    d.loadDelayMs = 30;
    d.saveDelayMs = 30;
    const t = Date.now();
    await d.save("a", new Uint8Array([1]));
    await d.load("a");
    expect(Date.now() - t).toBeGreaterThanOrEqual(50);
  });
});

describe("DrizzleStore error redaction", () => {
  const url = "postgres://user:secretpw@host:5432/app";
  const failing = () => {
    throw new Error(`connection to ${url} refused`);
  };
  // Only the query-builder entry points are reached before the throw.
  const db = { select: failing, insert: failing } as unknown as ConstructorParameters<
    typeof DrizzleStore
  >[0];
  const store = new DrizzleStore(db, async () => {}, [url]);

  it("redacts the url from a load error", async () => {
    const err: unknown = await store.load("r").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("refused");
    expect((err as Error).message).not.toContain("secretpw");
    expect((err as Error).cause).toBeUndefined();
  });

  it("redacts the url from a save error", async () => {
    const err: unknown = await store
      .save("r", new Uint8Array([1]))
      .catch((e: unknown) => e);
    expect((err as Error).message).toContain("refused");
    expect((err as Error).message).not.toContain("secretpw");
  });
});

describe("DrizzleStore error reasons", () => {
  const url = "postgres://user:secretpw@host:5432/app";
  // drizzle wraps the driver's error in a "Failed query" carrying the SQL and params.
  const failing = () => {
    throw new Error(`Failed query: insert into "boards" ${"x".repeat(300)}\nparams: r`, {
      cause: Object.assign(new Error(`connection to ${url} refused`), {
        code: "ECONNREFUSED",
      }),
    });
  };
  const db = { select: failing, insert: failing } as unknown as ConstructorParameters<
    typeof DrizzleStore
  >[0];
  const store = new DrizzleStore(db, async () => {}, [url]);

  it("leads a save error with the cause, redacted, on one line", async () => {
    const err = (await store
      .save("r", new Uint8Array([1]))
      .catch((e: unknown) => e)) as Error;
    expect(err.message.slice(0, 200)).toContain("ECONNREFUSED");
    expect(err.message).toMatch(/^connection to \*\*\* refused/);
    expect(err.message).toContain("Failed query");
    expect(err.message).not.toContain("secretpw");
    expect(err.message).not.toContain("\n");
    expect(err.cause).toBeUndefined();
  });

  it("leads a load error with the cause too", async () => {
    const err = (await store.load("r").catch((e: unknown) => e)) as Error;
    expect(err.message.slice(0, 200)).toContain("ECONNREFUSED");
  });
});

describe("postgres pool 'error' handler", () => {
  // Against the real database when DATABASE_URL is set, so the store is
  // shown to keep saving; otherwise against a pool that never connects.
  const url = pgUrl ?? "postgres://u:secretpw@127.0.0.1:1/x";
  const password = new URL(url).password;

  it("logs one redacted line per minute and leaves the store working", async () => {
    const RealPool = pg.Pool;
    const pools: pg.Pool[] = [];
    const spy = vi.spyOn(pg, "Pool").mockImplementation(function (config) {
      const pool = new RealPool(config);
      pools.push(pool);
      return pool;
    });
    const lines: string[] = [];
    let opened: Awaited<ReturnType<typeof openStore>>;
    try {
      opened = await openStore({ DATABASE_URL: url }, { log: (l) => lines.push(l) });
    } finally {
      spy.mockRestore();
    }
    expect(opened.ok).toBe(Boolean(pgUrl));
    expect(pools).toHaveLength(1);
    const pool = pools[0];
    lines.length = 0;

    pool.emit("error", new Error(`terminating connection to ${url}`), {} as pg.PoolClient);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("terminating connection");
    if (password) expect(lines[0]).not.toContain(password);
    expect(lines[0]).not.toContain(url);
    expect(lines[0]).not.toContain("postgres://");

    pool.emit("error", new Error("again"), {} as pg.PoolClient);
    expect(lines).toHaveLength(1);

    if (opened.ok) {
      const id = `room-${Math.random().toString(36).slice(2)}`;
      await opened.store.save(id, new Uint8Array([4, 2]));
      expect(await opened.store.load(id)).toEqual(new Uint8Array([4, 2]));
      await opened.store.close();
    }
  });
});
