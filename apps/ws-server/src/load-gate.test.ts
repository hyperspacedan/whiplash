import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import { Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import { WebsocketProvider } from "y-websocket";
import { DrizzleStore, MemoryStore } from "./persistence/store.js";
import { RoomRegistry } from "./rooms.js";
import { CLOSE_TRY_AGAIN, createWsServer } from "./server.js";

type WsServer = Awaited<ReturnType<typeof createWsServer>>;

const servers = new Set<WsServer>();
const providers = new Set<WebsocketProvider>();
const sockets = new Set<WebSocket>();
const localAwareness = new Set<Awareness>();
const registries = new Set<RoomRegistry>();

afterEach(async () => {
  for (const p of providers) {
    p.destroy();
    p.doc.destroy();
  }
  providers.clear();
  for (const s of sockets) s.terminate();
  sockets.clear();
  for (const a of localAwareness) a.doc.destroy();
  localAwareness.clear();
  await Promise.all([...servers].map((s) => s.close()));
  servers.clear();
  for (const r of registries) r.destroy();
  registries.clear();
});

async function startServer(
  opts: Partial<Parameters<typeof createWsServer>[0]> = {},
): Promise<WsServer> {
  const server = await createWsServer({ port: 0, log: () => {}, ...opts });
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

function rawClient(port: number, path: string): WebSocket {
  const socket = new WebSocket(`ws://localhost:${port}${path}`);
  sockets.add(socket);
  return socket;
}

function opened(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
}

function closed(socket: WebSocket): Promise<number> {
  return new Promise((resolve) => {
    socket.once("close", (code) => resolve(code));
  });
}

/** A raw-protocol awareness message announcing `{ user: { name } }`. */
function awarenessMessage(name: string): { clientId: number; bytes: Uint8Array } {
  const awareness = new Awareness(new Y.Doc());
  localAwareness.add(awareness);
  awareness.setLocalState({ user: { name } });
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 1);
  encoding.writeVarUint8Array(
    encoder,
    encodeAwarenessUpdate(awareness, [awareness.clientID]),
  );
  return { clientId: awareness.clientID, bytes: encoding.toUint8Array(encoder) };
}

/** An encoded doc whose `nodes` map holds one entry. */
function rowWithNode(key: string, value: string): Uint8Array {
  const doc = new Y.Doc();
  doc.getMap("nodes").set(key, value);
  const row = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return row;
}

function storeWith(roomId: string, row: Uint8Array): MemoryStore {
  const store = new MemoryStore();
  store.rows.set(roomId, row);
  return store;
}

describe("load gate", () => {
  it("loads a stored row into the first client", async () => {
    const store = storeWith("r-load", rowWithNode("stored", "from-db"));
    store.loadDelayMs = 200;
    const { port, rooms } = await startServer({ store });

    const a = connect(port, "r-load");
    await synced(a);

    expect(a.doc.getMap("nodes").get("stored")).toBe("from-db");
    const room = rooms.get("r-load");
    expect(room.state).toBe("ready");
    expect(room.persisted).toBe(true);
  });

  it("loses nothing a client sends while the room is loading", async () => {
    const store = storeWith("r-queue", rowWithNode("stored", "from-db"));
    store.loadDelayMs = 300;
    const { port, rooms } = await startServer({ store });

    const a = connect(port, "r-queue");
    await waitFor(() => a.wsconnected);
    expect(rooms.get("r-queue").state).toBe("loading");
    a.doc.getMap("nodes").set("mine", "edit");

    await synced(a);
    await waitFor(
      () =>
        a.doc.getMap("nodes").get("stored") === "from-db" &&
        a.doc.getMap("nodes").get("mine") === "edit",
    );

    const b = connect(port, "r-queue");
    await synced(b);
    await waitFor(
      () =>
        b.doc.getMap("nodes").get("stored") === "from-db" &&
        b.doc.getMap("nodes").get("mine") === "edit",
    );
  });

  it("sends nothing, not even sync step 1, before the load resolves", async () => {
    const store = storeWith("r-quiet", rowWithNode("stored", "from-db"));
    store.loadDelayMs = 300;
    const { port } = await startServer({ store });

    const raw = rawClient(port, "/r-quiet");
    const received: Buffer[] = [];
    raw.on("message", (data) => received.push(data as Buffer));
    await opened(raw);

    await sleep(200);
    expect(received).toHaveLength(0);

    await waitFor(() => received.length > 0, 1000);
    expect(received[0][0]).toBe(0); // messageSync
  });

  it("closes waiting connections with 1013 on load failure and retries on the next connection", async () => {
    const lines: string[] = [];
    const store = storeWith("r-fail", rowWithNode("stored", "from-db"));
    store.loadDelayMs = 50;
    store.failLoad = new Error("db down");
    const { port, rooms } = await startServer({
      store,
      log: (line) => lines.push(line),
    });

    const raw = rawClient(port, "/r-fail");
    expect(await closed(raw)).toBe(CLOSE_TRY_AGAIN);
    expect(CLOSE_TRY_AGAIN).toBe(1013);
    await waitFor(() => rooms.size === 0);
    expect(lines.some((l) => l.includes("r-fail") && l.includes("db down"))).toBe(
      true,
    );

    store.failLoad = undefined;
    const a = connect(port, "r-fail");
    await synced(a);
    expect(a.doc.getMap("nodes").get("stored")).toBe("from-db");
    expect(rooms.get("r-fail").state).toBe("ready");
  });

  it("logs a store's load failure with its secrets redacted", async () => {
    const lines: string[] = [];
    const url = "postgres://user:secretpw@host:5432/app";
    const db = {
      select: () => {
        throw new Error(`connection to ${url} refused`);
      },
    } as unknown as ConstructorParameters<typeof DrizzleStore>[0];
    const store = new DrizzleStore(db, async () => {}, [url]);
    const { port } = await startServer({
      store,
      log: (line) => lines.push(line),
    });

    const raw = rawClient(port, "/r-secret");
    expect(await closed(raw)).toBe(CLOSE_TRY_AGAIN);
    const line = lines.find((l) => l.includes("r-secret"));
    expect(line).toContain("refused");
    expect(line).not.toContain("secretpw");
    expect(line).not.toContain("user:");
  });

  it("closes with 1013 on timeout and discards the late result", async () => {
    const rowA = rowWithNode("a", "stale");
    const rowB = rowWithNode("b", "fresh");
    let resolveFirst!: (row: Uint8Array | null) => void;
    let calls = 0;
    const store = new MemoryStore();
    store.loadHook = () => {
      calls += 1;
      if (calls === 1) {
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(rowB);
    };
    const { port, rooms } = await startServer({ store, loadTimeoutMs: 100 });

    const raw = rawClient(port, "/r-timeout");
    expect(await closed(raw)).toBe(CLOSE_TRY_AGAIN);
    await waitFor(() => rooms.size === 0);

    const a = connect(port, "r-timeout");
    await synced(a);
    const room = rooms.get("r-timeout");
    expect(room.state).toBe("ready");

    // The first load resolves only now, long after its timeout.
    resolveFirst(rowA);
    await sleep(100);

    expect(calls).toBe(2);
    expect(rooms.get("r-timeout")).toBe(room);
    expect(room.doc.getMap("nodes").get("b")).toBe("fresh");
    expect(room.doc.getMap("nodes").has("a")).toBe(false);
    expect(a.doc.getMap("nodes").get("b")).toBe("fresh");
    expect(a.doc.getMap("nodes").has("a")).toBe(false);
  });

  it("closes a connection whose queue overflows with 1013 and leaves the others alone", async () => {
    const store = storeWith("r-flood", rowWithNode("stored", "from-db"));
    store.loadDelayMs = 400;
    const { port, rooms } = await startServer({ store });

    const b = connect(port, "r-flood");
    await waitFor(() => b.wsconnected);

    // Exactly at the bound: kept, and drained in order once the load settles.
    const full = rawClient(port, "/r-flood");
    await opened(full);
    const kept = awarenessMessage("Kept");
    for (let i = 0; i < 256; i++) full.send(kept.bytes);

    // One past the bound: closed.
    const flood = rawClient(port, "/r-flood");
    await opened(flood);
    const floodClosed = closed(flood);
    const dropped = awarenessMessage("Flood");
    for (let i = 0; i < 257; i++) flood.send(dropped.bytes);
    expect(await floodClosed).toBe(CLOSE_TRY_AGAIN);
    expect(rooms.get("r-flood").state).toBe("loading");

    await synced(b);
    expect(b.doc.getMap("nodes").get("stored")).toBe("from-db");
    await waitFor(() => b.awareness.getStates().has(kept.clientId));
    expect(full.readyState).toBe(WebSocket.OPEN);
    expect(b.awareness.getStates().has(dropped.clientId)).toBe(false);

    const c = connect(port, "r-flood");
    await synced(c);
    b.doc.getMap("nodes").set("after", "yes");
    await waitFor(() => c.doc.getMap("nodes").get("after") === "yes");
    expect(b.wsconnected).toBe(true);
  });

  it("runs a room with a corrupt row unpersisted and leaves the row untouched", async () => {
    const lines: string[] = [];
    const corrupt = new Uint8Array([1, 2, 3]);
    const store = storeWith("r-corrupt", corrupt);
    const { port, rooms } = await startServer({
      store,
      log: (line) => lines.push(line),
    });

    const a = connect(port, "r-corrupt");
    await synced(a);

    expect(a.doc.getMap("nodes").size).toBe(0);
    const room = rooms.get("r-corrupt");
    expect(room.state).toBe("unpersisted");
    expect(room.persisted).toBe(false);
    expect(await room.whenSettled()).toBe("unpersisted");
    expect(store.rows.get("r-corrupt")).toEqual(new Uint8Array([1, 2, 3]));
    expect(lines.some((l) => l.includes("r-corrupt"))).toBe(true);

    // It still syncs in memory.
    const b = connect(port, "r-corrupt");
    await synced(b);
    a.doc.getMap("nodes").set("n", 1);
    await waitFor(() => b.doc.getMap("nodes").get("n") === 1);
  });

  it("cleans up a connection that closes while still queued", async () => {
    const store = storeWith("r-leave", rowWithNode("stored", "from-db"));
    store.loadDelayMs = 200;
    const { port, rooms } = await startServer({ store, roomIdleMs: 500 });

    const raw = rawClient(port, "/r-leave");
    await opened(raw);
    raw.send(awarenessMessage("Gone").bytes);
    const room = rooms.get("r-leave");
    await waitFor(() => room.conns.size === 1);
    const rawClosed = closed(raw);
    raw.close();
    await rawClosed;
    await waitFor(() => room.conns.size === 0);

    expect(await room.whenSettled()).toBe("ready");
    expect(room.awareness.getStates().size).toBe(0);
    expect(rooms.size).toBe(1);
    await waitFor(() => rooms.size === 0, 1500);
  });
});

describe("room states", () => {
  it("is unpersisted and usable at once without a store", async () => {
    const registry = new RoomRegistry();
    registries.add(registry);
    const room = registry.get("r-nostore");
    expect(room.state).toBe("unpersisted");
    expect(room.persisted).toBe(false);
    expect(await room.whenSettled()).toBe("unpersisted");
  });

  it("ignores a load result that arrives after the registry is destroyed", async () => {
    let resolveLoad!: (row: Uint8Array | null) => void;
    const store = new MemoryStore();
    store.loadHook = () =>
      new Promise((resolve) => {
        resolveLoad = resolve;
      });
    const registry = new RoomRegistry({ store, log: () => {} });
    const room = registry.get("r-gone");
    const settled = room.whenSettled();
    registry.destroy();

    expect(await settled).toBe("failed");
    resolveLoad(rowWithNode("late", "x"));
    await sleep(10);
    expect(registry.size).toBe(0);
  });
});
