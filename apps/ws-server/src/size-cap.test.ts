import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { MemoryStore } from "./persistence/store.js";
import { encodeDocUpdate } from "./protocol.js";
import { CLOSE_ROOM_TOO_LARGE, createWsServer } from "./server.js";

type WsServer = Awaited<ReturnType<typeof createWsServer>>;

const MIB = 1024 * 1024;
const servers = new Set<WsServer>();
const providers = new Set<WebsocketProvider>();
const sockets = new Set<WebSocket>();

afterEach(async () => {
  for (const p of providers) {
    p.destroy();
    p.doc.destroy();
  }
  providers.clear();
  for (const s of sockets) s.terminate();
  sockets.clear();
  await Promise.all([...servers].map((s) => s.close()));
  servers.clear();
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

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

function rawClient(port: number, room: string): WebSocket {
  const socket = new WebSocket(`ws://localhost:${port}/${room}`);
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
  return new Promise((resolve) => socket.once("close", (code) => resolve(code)));
}

/** An update that inserts `bytes` characters of text under `key`. */
function textUpdate(key: string, bytes: number): Uint8Array {
  const doc = new Y.Doc();
  doc.getText(key).insert(0, "x".repeat(bytes));
  const update = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}

describe("room size cap", () => {
  it("closes the sender with 4413 and leaves the room and other clients alone", async () => {
    const { port, rooms } = await startServer({ maxRoomBytes: 64 * 1024 });
    const b = connect(port, "cap");
    await synced(b);

    const a = rawClient(port, "cap");
    await opened(a);
    a.send(encodeDocUpdate(textUpdate("small", 1000)));
    await waitFor(() => b.doc.getText("small").length === 1000);

    const code = closed(a);
    a.send(encodeDocUpdate(textUpdate("big", 100 * 1024)));
    expect(await code).toBe(CLOSE_ROOM_TOO_LARGE);

    expect(rooms.get("cap").doc.getText("big").length).toBe(0);
    expect(b.doc.getText("big").length).toBe(0);
    expect(b.wsconnected).toBe(true);
    b.doc.getText("more").insert(0, "still working");
    await waitFor(() => rooms.get("cap").doc.getText("more").length > 0);
  });

  it("rejects a 3 MiB update in a 2 MiB room", async () => {
    const row = textUpdate("stored", 2 * MIB);
    const store = new MemoryStore();
    store.rows.set("full", row);
    const { port, rooms } = await startServer({ store });

    const a = rawClient(port, "full");
    await opened(a);
    const code = closed(a);
    a.send(encodeDocUpdate(textUpdate("big", 3 * MIB)));
    expect(await code).toBe(CLOSE_ROOM_TOO_LARGE);
    expect(rooms.get("full").doc.getText("big").length).toBe(0);
  });

  it("keeps counting updates admitted while a save is in flight", async () => {
    const store = new MemoryStore();
    store.saveDelayMs = 300;
    const { port, rooms } = await startServer({
      store,
      maxRoomBytes: 64 * 1024,
      saveDebounceMs: 10,
      saveMaxWaitMs: 50,
    });
    const a = rawClient(port, "flight");
    await opened(a);
    a.send(encodeDocUpdate(textUpdate("one", 30 * 1024)));
    // Past the debounce, so the first save is now in flight.
    await new Promise((r) => setTimeout(r, 100));
    a.send(encodeDocUpdate(textUpdate("two", 20 * 1024)));
    await waitFor(() => rooms.get("flight").doc.getText("two").length > 0);
    await waitFor(() => store.rows.has("flight"));
    await new Promise((r) => setTimeout(r, 20));

    const code = closed(a);
    a.send(encodeDocUpdate(textUpdate("three", 20 * 1024)));
    expect(await code).toBe(CLOSE_ROOM_TOO_LARGE);
    expect(rooms.get("flight").doc.getText("three").length).toBe(0);
  });

  it("keeps an upper-bound estimate when a size check runs mid-save", async () => {
    const store = new MemoryStore();
    store.saveDelayMs = 300;
    const { port, rooms } = await startServer({
      store,
      maxRoomBytes: 64 * 1024,
      saveDebounceMs: 10,
      saveMaxWaitMs: 50,
    });
    const a = rawClient(port, "remeasure");
    await opened(a);
    // The same update three times: counted three times, stored once, so
    // the estimate (~60 KiB) over-counts the doc (~20 KiB) as the save starts.
    const repeated = textUpdate("one", 20 * 1024);
    for (let i = 0; i < 3; i++) a.send(encodeDocUpdate(repeated));
    await new Promise((r) => setTimeout(r, 100));
    const room = rooms.get("remeasure");
    // Crosses the estimate but not the exact size, so it is measured exactly.
    a.send(encodeDocUpdate(textUpdate("two", 10 * 1024)));
    a.send(encodeDocUpdate(textUpdate("three", 10 * 1024)));
    await waitFor(() => room.doc.getText("three").length > 0);
    await waitFor(() => store.rows.has("remeasure"));

    const estimate = (room as unknown as { sizeEstimate: number }).sizeEstimate;
    expect(estimate).toBeGreaterThanOrEqual(Y.encodeStateAsUpdate(room.doc).length);

    const code = closed(a);
    a.send(encodeDocUpdate(textUpdate("four", 30 * 1024)));
    expect(await code).toBe(CLOSE_ROOM_TOO_LARGE);
    expect(room.doc.getText("four").length).toBe(0);
  });

  it("also checks messages queued while the room loads", async () => {
    const store = new MemoryStore();
    store.loadDelayMs = 200;
    const { port, rooms } = await startServer({ store, maxRoomBytes: 64 * 1024 });

    const a = rawClient(port, "queued");
    await opened(a);
    const code = closed(a);
    a.send(encodeDocUpdate(textUpdate("big", 100 * 1024)));
    expect(await code).toBe(CLOSE_ROOM_TOO_LARGE);
    expect(rooms.get("queued").doc.getText("big").length).toBe(0);
  });

  it("syncs and saves a 3 MiB board under the real 4 MiB cap", async () => {
    const store = new MemoryStore();
    const { port } = await startServer({
      store,
      saveDebounceMs: 20,
      saveMaxWaitMs: 100,
    });
    const a = connect(port, "big");
    await synced(a);
    a.doc.getText("t").insert(0, "x".repeat(3 * MIB));

    const b = connect(port, "big");
    await waitFor(() => b.doc.getText("t").length === 3 * MIB);
    await waitFor(() => (store.rows.get("big")?.length ?? 0) > 3 * MIB);
    expect(a.wsconnected).toBe(true);
    expect(b.wsconnected).toBe(true);
  });
});
