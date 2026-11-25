import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { MemoryStore } from "./persistence/store.js";
import {
  CLOSE_BUSY,
  CLOSE_RATE_LIMITED,
  CLOSE_TOO_MANY_CONNECTIONS,
  createWsServer,
} from "./server.js";

type WsServer = Awaited<ReturnType<typeof createWsServer>>;

const servers = new Set<WsServer>();
const sockets = new Set<WebSocket>();
const providers = new Set<WebsocketProvider>();

afterEach(async () => {
  vi.useRealTimers();
  for (const p of providers) {
    p.destroy();
    p.doc.destroy();
  }
  providers.clear();
  for (const s of sockets) s.terminate();
  sockets.clear();
  await Promise.all([...servers].map((s) => s.close({ fast: true })));
  servers.clear();
});

async function startServer(
  opts: Partial<Parameters<typeof createWsServer>[0]> = {},
): Promise<WsServer> {
  const server = await createWsServer({
    port: 0,
    log: () => {},
    env: {},
    ...opts,
  });
  servers.add(server);
  return server;
}

/** A raw client; every connection comes from 127.0.0.1. */
function open(port: number, room: string): WebSocket {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/${room}`);
  ws.on("error", () => {});
  sockets.add(ws);
  return ws;
}

/** "admitted" once the server sends its first message, else the close code. */
function outcome(ws: WebSocket): Promise<"admitted" | number> {
  return new Promise((resolve) => {
    ws.once("message", () => resolve("admitted"));
    ws.once("close", (code) => resolve(code));
  });
}

async function connect(port: number, room: string): Promise<WebSocket> {
  const ws = open(port, room);
  expect(await outcome(ws)).toBe("admitted");
  return ws;
}

async function attempt(port: number, room: string): Promise<"admitted" | number> {
  return outcome(open(port, room));
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Closes the client and waits until the server has let go of it. */
async function leave(server: WsServer, ws: WebSocket, room: string): Promise<void> {
  const r = server.rooms.get(room);
  const before = r.conns.size;
  ws.close();
  await waitFor(() => r.conns.size < before);
}

describe("per-IP connection cap", () => {
  it("closes the connection over the cap with 4430, and admits again once one leaves", async () => {
    const server = await startServer({ limits: { maxConnsPerIp: 2 } });
    const first = await connect(server.port, "a");
    await connect(server.port, "b");
    expect(await attempt(server.port, "c")).toBe(CLOSE_TOO_MANY_CONNECTIONS);
    await leave(server, first, "a");
    expect(await attempt(server.port, "c")).toBe("admitted");
  });
});

describe("per-room connection cap", () => {
  it("closes a third connection into a full room with 4503; another room still connects", async () => {
    const server = await startServer({ limits: { maxConnsPerRoom: 2 } });
    await connect(server.port, "a");
    await connect(server.port, "a");
    expect(await attempt(server.port, "a")).toBe(CLOSE_BUSY);
    expect(await attempt(server.port, "b")).toBe("admitted");
  });
});

describe("room-count cap", () => {
  it("evicts the least-recently-used idle clean room to make space", async () => {
    const server = await startServer({ limits: { maxRooms: 2 } });
    const a = await connect(server.port, "a");
    const b = await connect(server.port, "b");
    // b is released first, so a is the more recently used.
    await leave(server, b, "b");
    await leave(server, a, "a");
    expect(await attempt(server.port, "c")).toBe("admitted");
    expect(server.rooms.has("b")).toBe(false);
    expect(server.rooms.has("a")).toBe(true);
    expect(server.rooms.has("c")).toBe(true);
    expect(server.rooms.size).toBe(2);
  });

  it("closes a new room with 4503 when every room has a live connection", async () => {
    const server = await startServer({ limits: { maxRooms: 2 } });
    await connect(server.port, "a");
    await connect(server.port, "b");
    expect(await attempt(server.port, "c")).toBe(CLOSE_BUSY);
    expect(server.rooms.size).toBe(2);
    expect(server.rooms.has("c")).toBe(false);
  });

  it("closes a new room with 4503 rather than evict a dirty idle room", async () => {
    const store = new MemoryStore();
    store.failSave = new Error("save refused");
    const server = await startServer({
      limits: { maxRooms: 2 },
      store,
      saveDebounceMs: 10,
      saveMaxWaitMs: 20,
      // The store never accepts a save, so close() would wait out the default.
      shutdownFlushMs: 50,
    });
    const provider = new WebsocketProvider(
      `ws://127.0.0.1:${server.port}`,
      "dirty",
      new Y.Doc(),
      {
        WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
        disableBc: true,
      },
    );
    providers.add(provider);
    await waitFor(() => provider.synced);
    const dirty = server.rooms.get("dirty");
    provider.doc.getMap("nodes").set("n1", "x");
    await waitFor(() => dirty.dirty);
    provider.destroy();
    provider.doc.destroy();
    providers.delete(provider);
    await waitFor(() => dirty.conns.size === 0);

    await connect(server.port, "live");
    expect(dirty.dirty).toBe(true);
    expect(await attempt(server.port, "c")).toBe(CLOSE_BUSY);
    expect(server.rooms.has("dirty")).toBe(true);
    expect(server.rooms.has("c")).toBe(false);
  });
});

describe("new-room rate per IP", () => {
  it("closes a third new room within a minute with 4429; joins are not counted", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const server = await startServer({ limits: { maxNewRoomsPerIpPerMin: 2 } });
    await connect(server.port, "r1");
    await connect(server.port, "r2");
    // Joining an existing room is not a new room.
    expect(await attempt(server.port, "r1")).toBe("admitted");
    expect(await attempt(server.port, "r3")).toBe(CLOSE_RATE_LIMITED);
    expect(server.rooms.has("r3")).toBe(false);
    vi.setSystemTime(Date.now() + 60_001);
    expect(await attempt(server.port, "r3")).toBe("admitted");
  });
});

describe("new-room rate side effects", () => {
  it("neither loads nor evicts a room for a rate-limited attempt", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const loads: string[] = [];
    const store = new MemoryStore();
    store.loadHook = async (roomId) => {
      loads.push(roomId);
      return null;
    };
    const server = await startServer({
      store,
      limits: { maxRooms: 2, maxNewRoomsPerIpPerMin: 2 },
    });
    const a = await connect(server.port, "a");
    const b = await connect(server.port, "b");
    await leave(server, a, "a");
    await leave(server, b, "b");
    // Both rooms are idle and clean, so admit would evict one for "c".
    expect(await attempt(server.port, "c")).toBe(CLOSE_RATE_LIMITED);
    expect(loads).toEqual(["a", "b"]);
    expect(server.rooms.has("a")).toBe(true);
    expect(server.rooms.has("b")).toBe(true);
    expect(server.rooms.has("c")).toBe(false);
  });

  it("answers 4503, not 4429, when the registry is full as well", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const server = await startServer({
      limits: { maxRooms: 2, maxNewRoomsPerIpPerMin: 2 },
    });
    await connect(server.port, "a");
    await connect(server.port, "b");
    expect(await attempt(server.port, "c")).toBe(CLOSE_BUSY);
  });
});

describe("total connection cap", () => {
  it("sets the HTTP server's maxConnections", async () => {
    const server = await startServer({ limits: { maxConnections: 3 } });
    expect(server.httpServer.maxConnections).toBe(3);
  });
});

describe("global send-backlog budget", () => {
  it("closes new connections with 4503 once the summed backlog exceeds the budget", async () => {
    const server = await startServer({
      limits: { maxBacklogBytesTotal: 100 },
      backlogBytes: () => 60,
    });
    await connect(server.port, "a");
    // One open connection: 60 bytes, within budget.
    await connect(server.port, "a");
    // Two: 120 bytes, over it.
    expect(await attempt(server.port, "b")).toBe(CLOSE_BUSY);
  });
});
