import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { MemoryStore } from "./persistence/store.js";
import { createWsServer } from "./server.js";

type WsServer = Awaited<ReturnType<typeof createWsServer>>;

const servers = new Set<WsServer>();
const providers = new Set<WebsocketProvider>();

afterEach(async () => {
  for (const p of providers) {
    p.destroy();
    p.doc.destroy();
  }
  providers.clear();
  await Promise.all([...servers].map((s) => s.close({ fast: true })));
  servers.clear();
});

/** A MemoryStore that counts save calls and can fail saves for chosen rooms. */
class TrackingStore extends MemoryStore {
  saveCalls: string[] = [];
  failRooms = new Set<string>();

  override async save(roomId: string, state: Uint8Array): Promise<void> {
    this.saveCalls.push(roomId);
    if (this.failRooms.has(roomId)) {
      if (this.saveDelayMs) await sleep(this.saveDelayMs);
      throw new Error(`save refused for ${roomId}`);
    }
    return super.save(roomId, state);
  }
}

async function startServer(
  opts: Partial<Parameters<typeof createWsServer>[0]> = {},
): Promise<WsServer> {
  const server = await createWsServer({
    port: 0,
    log: () => {},
    saveDebounceMs: 50,
    saveMaxWaitMs: 200,
    ...opts,
  });
  servers.add(server);
  return server;
}

function connect(port: number, room: string): WebsocketProvider {
  const provider = new WebsocketProvider(
    `ws://localhost:${port}`,
    room,
    new Y.Doc(),
    {
      WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
      disableBc: true,
      maxBackoffTime: 100,
    },
  );
  providers.add(provider);
  return provider;
}

function leave(provider: WebsocketProvider): void {
  provider.destroy();
  provider.doc.destroy();
  providers.delete(provider);
}

function synced(provider: WebsocketProvider): Promise<void> {
  if (provider.synced) return Promise.resolve();
  return new Promise((resolve) => {
    const onSync = (state: boolean) => {
      if (!state) return;
      provider.off("sync", onSync);
      resolve();
    };
    provider.on("sync", onSync);
  });
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("waitFor timed out");
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The `nodes` map of a stored row, as plain JSON. */
function storedNodes(row: Uint8Array | undefined): unknown {
  const doc = new Y.Doc();
  if (row) Y.applyUpdate(doc, row);
  const nodes = doc.getMap("nodes").toJSON();
  doc.destroy();
  return nodes;
}

function rowWithNode(key: string, value: string): Uint8Array {
  const doc = new Y.Doc();
  doc.getMap("nodes").set(key, value);
  const row = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return row;
}

describe("saving", () => {
  it("saves an edit after the debounce and logs it", async () => {
    const lines: string[] = [];
    const store = new TrackingStore();
    const { port } = await startServer({ store, log: (l) => lines.push(l) });

    const a = connect(port, "r-save");
    await synced(a);
    a.doc.getMap("nodes").set("n1", "API");
    await sleep(20);
    expect(store.rows.has("r-save")).toBe(false);

    await waitFor(() => store.rows.has("r-save"));
    expect(storedNodes(store.rows.get("r-save"))).toEqual({ n1: "API" });
    const bytes = store.rows.get("r-save")!.length;
    expect(lines).toContain(`saved room r-save (${bytes} bytes)`);
  });

  it("saves at once when the last client leaves, before the debounce", async () => {
    const store = new TrackingStore();
    const { port, rooms } = await startServer({
      store,
      saveDebounceMs: 5000,
      saveMaxWaitMs: 5000,
    });

    const a = connect(port, "r-leave");
    await synced(a);
    a.doc.getMap("nodes").set("n1", "API");
    const room = rooms.get("r-leave");
    await waitFor(() => room.doc.getMap("nodes").get("n1") === "API");
    expect(store.rows.has("r-leave")).toBe(false);

    leave(a);
    await waitFor(() => store.rows.has("r-leave"), 1000);
    expect(storedNodes(store.rows.get("r-leave"))).toEqual({ n1: "API" });
  });

  it("does not drop a room while its flush is in flight; a rejoin reuses it", async () => {
    const store = new TrackingStore();
    store.saveDelayMs = 400;
    const { port, rooms } = await startServer({
      store,
      roomIdleMs: 50,
      saveDebounceMs: 5000,
      saveMaxWaitMs: 5000,
    });

    const a = connect(port, "r-slow");
    await synced(a);
    a.doc.getMap("nodes").set("n1", "API");
    const before = rooms.get("r-slow");
    await waitFor(() => before.doc.getMap("nodes").get("n1") === "API");

    leave(a);
    await waitFor(() => store.saveCalls.length === 1);
    await sleep(150); // well past the idle timer, still inside the save
    expect(rooms.size).toBe(1);
    expect(store.rows.has("r-slow")).toBe(false);

    const b = connect(port, "r-slow");
    await synced(b);
    expect(rooms.get("r-slow")).toBe(before);
    expect(b.doc.getMap("nodes").get("n1")).toBe("API");

    await waitFor(() => store.rows.has("r-slow"), 1000);
    await sleep(100);
    expect(rooms.size).toBe(1); // b is still connected

    leave(b);
    await waitFor(() => rooms.size === 0, 1000);
  });

  it("does not drop a room whose saves fail while it is dirty", async () => {
    const store = new TrackingStore();
    store.failRooms.add("r-fail");
    const { port, rooms } = await startServer({ store, roomIdleMs: 50 });

    const a = connect(port, "r-fail");
    await synced(a);
    a.doc.getMap("nodes").set("n1", "API");
    await waitFor(() => store.saveCalls.length > 0);

    leave(a);
    await sleep(300);
    expect(rooms.size).toBe(1);
    expect(store.rows.has("r-fail")).toBe(false);

    store.failRooms.clear();
    await waitFor(() => rooms.size === 0, 3000);
    expect(storedNodes(store.rows.get("r-fail"))).toEqual({ n1: "API" });
  });

  it("never saves a room on account of its load alone", async () => {
    const lines: string[] = [];
    const store = new TrackingStore();
    store.rows.set("r-loaded", rowWithNode("stored", "from-db"));
    const server = await startServer({ store, log: (l) => lines.push(l) });

    const a = connect(server.port, "r-loaded");
    await synced(a);
    expect(a.doc.getMap("nodes").get("stored")).toBe("from-db");
    await sleep(300);
    expect(store.saveCalls).toEqual([]);

    leave(a);
    await sleep(100);
    await server.close();
    expect(store.saveCalls).toEqual([]);
    expect(lines.some((l) => l.includes("flushed 0, missed 0"))).toBe(true);
  });

  it("never saves an unpersisted room", async () => {
    const store = new TrackingStore();
    store.rows.set("r-corrupt", new Uint8Array([1, 2, 3]));
    const server = await startServer({ store, roomIdleMs: 50 });

    const a = connect(server.port, "r-corrupt");
    await synced(a);
    expect(server.rooms.get("r-corrupt").state).toBe("unpersisted");
    a.doc.getMap("nodes").set("n1", "API");
    await sleep(300);

    leave(a);
    await sleep(200);
    await server.close();
    expect(store.saveCalls).toEqual([]);
    expect(store.rows.get("r-corrupt")).toEqual(new Uint8Array([1, 2, 3]));
  });
});

describe("join/leave against a failing store", () => {
  it("20 join/leave cycles cause at most 2 save attempts", async () => {
    const store = new TrackingStore();
    store.failSave = new Error("db down");
    const server = await startServer({
      store,
      saveDebounceMs: 10_000,
      saveMaxWaitMs: 10_000,
      shutdownFlushMs: 200,
    });
    const started = Date.now();
    for (let i = 0; i < 20; i++) {
      const p = connect(server.port, "r-loop");
      await synced(p);
      const room = server.rooms.get("r-loop");
      if (i === 0) {
        p.doc.getMap("nodes").set("n", 1);
        await waitFor(() => room.doc.getMap("nodes").get("n") === 1);
      }
      leave(p);
      // The server has seen the leave, so the room is released.
      await waitFor(() => room.conns.size === 0);
    }
    expect(Date.now() - started).toBeLessThan(2000);
    expect(store.saveCalls.length).toBeGreaterThanOrEqual(1);
    expect(store.saveCalls.length).toBeLessThanOrEqual(2);
  });
});

describe("shutdown", () => {
  it("flushes dirty rooms and reports the ones that missed the deadline", async () => {
    const lines: string[] = [];
    const store = new TrackingStore();
    store.failRooms.add("r-bad");
    const shutdownFlushMs = 500;
    const server = await startServer({
      store,
      log: (l) => lines.push(l),
      saveDebounceMs: 10_000,
      saveMaxWaitMs: 10_000,
      shutdownFlushMs,
    });

    const good = connect(server.port, "r-good");
    const bad = connect(server.port, "r-bad");
    await Promise.all([synced(good), synced(bad)]);
    good.doc.getMap("nodes").set("n", "good");
    bad.doc.getMap("nodes").set("n", "bad");
    const goodRoom = server.rooms.get("r-good");
    const badRoom = server.rooms.get("r-bad");
    await waitFor(
      () =>
        goodRoom.doc.getMap("nodes").get("n") === "good" &&
        badRoom.doc.getMap("nodes").get("n") === "bad",
    );

    const started = Date.now();
    await server.close();
    expect(Date.now() - started).toBeLessThan(shutdownFlushMs + 1000);
    expect(storedNodes(store.rows.get("r-good"))).toEqual({ n: "good" });
    expect(store.rows.has("r-bad")).toBe(false);
    expect(lines.some((l) => l.includes("flushed 1, missed 1"))).toBe(true);
  });

  it("closes the store after flushing", async () => {
    const store = new TrackingStore();
    const order: string[] = [];
    const save = store.save.bind(store);
    store.save = async (id, state) => {
      await save(id, state);
      order.push("save");
    };
    store.close = async () => {
      order.push("close");
    };
    const server = await startServer({
      store,
      saveDebounceMs: 10_000,
      saveMaxWaitMs: 10_000,
    });
    const a = connect(server.port, "r-order");
    await synced(a);
    a.doc.getMap("nodes").set("n", 1);
    const room = server.rooms.get("r-order");
    await waitFor(() => room.doc.getMap("nodes").get("n") === 1);

    await server.close();
    expect(order).toEqual(["save", "close"]);
  });

  it("a close() during a save still ends with the latest state stored", async () => {
    const lines: string[] = [];
    const store = new TrackingStore();
    store.saveDelayMs = 300;
    const server = await startServer({ store, log: (l) => lines.push(l) });

    const a = connect(server.port, "r-term");
    await synced(a);
    const room = server.rooms.get("r-term");
    a.doc.getMap("nodes").set("first", 1);
    await waitFor(() => store.saveCalls.length === 1);

    a.doc.getMap("nodes").set("second", 2);
    await waitFor(() => room.doc.getMap("nodes").get("second") === 2);
    const latest = room.doc.getMap("nodes").toJSON();

    await server.close();
    expect(latest).toEqual({ first: 1, second: 2 });
    expect(storedNodes(store.rows.get("r-term"))).toEqual(latest);
    expect(lines.some((l) => l.includes("flushed 1, missed 0"))).toBe(true);
  });

  it("once close() begins, every save comes from flushAll", async () => {
    const store = new TrackingStore();
    store.failSave = new Error("db down");
    const server = await startServer({ store, shutdownFlushMs: 1000 });
    let inFlushAll = false;
    const flushAll = server.rooms.flushAll.bind(server.rooms);
    server.rooms.flushAll = async (ms) => {
      inFlushAll = true;
      try {
        return await flushAll(ms);
      } finally {
        inFlushAll = false;
      }
    };
    let closing = false;
    /** For each save started after close() began: whether flushAll started it. */
    const fromFlushAll: boolean[] = [];
    const save = store.save.bind(store);
    store.save = (id, state) => {
      if (closing) fromFlushAll.push(inFlushAll);
      return save(id, state);
    };

    const a = connect(server.port, "r-writer");
    await synced(a);
    a.doc.getMap("nodes").set("n", 1);
    await waitFor(() => store.saveCalls.length === 1); // fails; retry due in 2 s
    const failedAt = Date.now();

    // A client that never answers the close handshake holds the drain open
    // for its 1 s grace, across the moment the retry falls due.
    const stubborn = new WebSocket(`ws://localhost:${server.port}/r-hold`);
    await new Promise((r) => stubborn.once("open", r));
    stubborn.pause();
    await sleep(Math.max(0, 1300 - (Date.now() - failedAt)));

    closing = true;
    await server.close();
    stubborn.terminate();
    expect(fromFlushAll.length).toBeGreaterThan(0);
    expect(fromFlushAll.every(Boolean)).toBe(true);
  });

  it("abandons a save still in flight at the deadline before closing the store", async () => {
    const lines: string[] = [];
    const store = new TrackingStore();
    store.saveDelayMs = 800;
    const events: string[] = [];
    const server = await startServer({
      store,
      log: (l) => {
        lines.push(l);
        if (l.includes("shutdown flushed")) events.push("shutdown logged");
      },
      saveDebounceMs: 10_000,
      saveMaxWaitMs: 10_000,
      shutdownFlushMs: 300,
      shutdownSettleMs: 200,
    });
    const settleSaves = server.rooms.settleSaves.bind(server.rooms);
    server.rooms.settleSaves = async (ms) => {
      events.push(`settle started, ${store.savesInFlight} in flight`);
      return settleSaves(ms);
    };
    store.close = async () => {
      events.push("store closed");
    };

    const a = connect(server.port, "r-inflight");
    await synced(a);
    a.doc.getMap("nodes").set("n", 1);
    const room = server.rooms.get("r-inflight");
    await waitFor(() => room.doc.getMap("nodes").get("n") === 1);

    await server.close();
    expect(lines.some((l) => l.includes("flushed 0, missed 1, abandoned 1"))).toBe(true);
    // The store is closed only after the in-flight save was given up on.
    expect(events).toEqual([
      "settle started, 1 in flight",
      "shutdown logged",
      "store closed",
    ]);
  });

  it("awaits a save still in flight at the flush deadline before closing the store", async () => {
    const lines: string[] = [];
    const store = new TrackingStore();
    store.saveDelayMs = 500;
    let inFlightAtClose: number | undefined;
    const server = await startServer({
      store,
      log: (l) => lines.push(l),
      saveDebounceMs: 10_000,
      saveMaxWaitMs: 10_000,
      shutdownFlushMs: 300,
      shutdownSettleMs: 2000,
    });
    store.close = async () => {
      inFlightAtClose = store.savesInFlight;
    };

    const a = connect(server.port, "r-settle");
    await synced(a);
    a.doc.getMap("nodes").set("n", 1);
    const room = server.rooms.get("r-settle");
    await waitFor(() => room.doc.getMap("nodes").get("n") === 1);

    await server.close();
    expect(lines.some((l) => l.includes("flushed 0, missed 1, abandoned 0"))).toBe(true);
    expect(inFlightAtClose).toBe(0);
    expect(storedNodes(store.rows.get("r-settle"))).toEqual({ n: 1 });
  });

  it("logs abandoned 0 when every save settled", async () => {
    const lines: string[] = [];
    const store = new TrackingStore();
    const server = await startServer({ store, log: (l) => lines.push(l) });
    await server.close();
    expect(lines.some((l) => l.includes("flushed 0, missed 0, abandoned 0"))).toBe(true);
  });

  it("close({ fast: true }) skips the close grace", async () => {
    const server = await startServer();
    // A raw socket that never answers the close handshake.
    const raw = new WebSocket(`ws://localhost:${server.port}/r-fast`);
    await new Promise((r) => raw.once("open", r));
    raw.pause();

    const started = Date.now();
    await server.close({ fast: true });
    expect(Date.now() - started).toBeLessThan(500);
    raw.terminate();
  });
});
