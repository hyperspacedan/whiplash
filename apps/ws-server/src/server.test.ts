import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import { Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import { WebsocketProvider } from "y-websocket";
import { createWsServer } from "./server.js";

type WsServer = Awaited<ReturnType<typeof createWsServer>>;

const servers = new Set<WsServer>();
const providers = new Set<WebsocketProvider>();
const sockets = new Set<WebSocket>();
const localAwareness = new Set<Awareness>();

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
});

async function startServer(
  opts: Partial<Parameters<typeof createWsServer>[0]> = {},
): Promise<WsServer> {
  const server = await createWsServer({ port: 0, ...opts });
  servers.add(server);
  return server;
}

async function stopServer(server: WsServer): Promise<void> {
  servers.delete(server);
  await server.close();
}

function connect(port: number, room: string): WebsocketProvider {
  const provider = new WebsocketProvider(
    `ws://localhost:${port}`,
    room,
    new Y.Doc(),
    {
      WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
      // Two providers in one process would otherwise sync over a
      // BroadcastChannel and bypass the server entirely.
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

function rawClient(
  port: number,
  path: string,
  opts: WebSocket.ClientOptions = {},
): WebSocket {
  const socket = new WebSocket(`ws://localhost:${port}${path}`, opts);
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

describe("http", () => {
  it("answers GET /health with 200 ok and anything else with 404", async () => {
    const { port } = await startServer();
    const health = await fetch(`http://localhost:${port}/health`);
    expect(health.status).toBe(200);
    expect(await health.text()).toBe("ok");
    const nope = await fetch(`http://localhost:${port}/nope`);
    expect(nope.status).toBe(404);
    await nope.text();
  });
});

describe("document sync", () => {
  it("syncs a Y.Map between two providers in the same room", async () => {
    const { port } = await startServer();
    const a = connect(port, "r1");
    const b = connect(port, "r1");
    await Promise.all([synced(a), synced(b)]);

    a.doc.getMap("nodes").set("n1", "hello");

    await waitFor(() => b.doc.getMap("nodes").get("n1") === "hello");
  });

  it("keeps rooms isolated", async () => {
    const { port } = await startServer();
    const a = connect(port, "r1");
    const other = connect(port, "r2");
    await Promise.all([synced(a), synced(other)]);

    a.doc.getMap("nodes").set("n1", "hello");
    const late = connect(port, "r1");
    await synced(late);
    await waitFor(() => late.doc.getMap("nodes").get("n1") === "hello");

    expect(other.doc.getMap("nodes").size).toBe(0);
  });

  it("repopulates a fresh room from client state after a restart", async () => {
    const first = await startServer();
    const a = connect(first.port, "r-restart");
    await synced(a);
    a.doc.getMap("nodes").set("before", 1);

    await stopServer(first);
    await waitFor(() => !a.wsconnected);
    a.doc.getMap("nodes").set("offline", 2);

    const second = await startServer({ port: first.port });
    expect(second.rooms).not.toBe(first.rooms);
    await waitFor(() => a.wsconnected && a.synced);

    const b = connect(second.port, "r-restart");
    await synced(b);
    await waitFor(
      () =>
        b.doc.getMap("nodes").get("before") === 1 &&
        b.doc.getMap("nodes").get("offline") === 2,
    );
  });
});

describe("awareness", () => {
  it("shares states and removes them when a provider leaves", async () => {
    const { port } = await startServer();
    const a = connect(port, "r1");
    const b = connect(port, "r1");
    await Promise.all([synced(a), synced(b)]);
    const aId = a.awareness.clientID;

    a.awareness.setLocalState({ user: { name: "A" } });
    await waitFor(() => b.awareness.getStates().get(aId)?.user?.name === "A");

    a.destroy();
    await waitFor(() => !b.awareness.getStates().has(aId));
  });

  it("sends existing states to a client that joins later", async () => {
    const { port, rooms } = await startServer();
    const a = connect(port, "r1");
    await synced(a);
    a.awareness.setLocalState({ user: { name: "A" } });
    const room = rooms.get("r1");
    await waitFor(() => room.awareness.getStates().has(a.awareness.clientID));

    const b = connect(port, "r1");
    await waitFor(
      () => b.awareness.getStates().get(a.awareness.clientID)?.user?.name === "A",
    );
  });

  it("removes a terminated raw client's state for the others", async () => {
    const { port } = await startServer({ heartbeatMs: 50 });
    const b = connect(port, "r-vanish");
    await synced(b);

    const raw = rawClient(port, "/r-vanish");
    await opened(raw);
    const { clientId, bytes } = awarenessMessage("Raw");
    raw.send(bytes);
    await waitFor(() => b.awareness.getStates().has(clientId));

    raw.terminate();
    await waitFor(() => !b.awareness.getStates().has(clientId), 500);
  });

  it("terminates a connection that stops answering pings", async () => {
    const { port } = await startServer({ heartbeatMs: 50 });
    const b = connect(port, "r-hb");
    await synced(b);

    const raw = rawClient(port, "/r-hb", { autoPong: false });
    await opened(raw);
    const rawClosed = closed(raw);
    const { clientId, bytes } = awarenessMessage("Silent");
    raw.send(bytes);
    await waitFor(() => b.awareness.getStates().has(clientId));

    expect(await rawClosed).toBe(1006);
    await waitFor(() => !b.awareness.getStates().has(clientId), 500);
    expect(b.wsconnected).toBe(true);
  });
});

describe("robustness", () => {
  it("closes an invalid room path with 4400", async () => {
    const { port, rooms } = await startServer();
    const raw = rawClient(port, "/bad%20id");
    expect(await closed(raw)).toBe(4400);
    expect(rooms.size).toBe(0);
  });

  it("closes a client that sends garbage with 1003 and keeps the room syncing", async () => {
    const { port } = await startServer();
    const a = connect(port, "r-garbage");
    const b = connect(port, "r-garbage");
    await Promise.all([synced(a), synced(b)]);

    const raw = rawClient(port, "/r-garbage");
    await opened(raw);
    const rawClosed = closed(raw);
    raw.send(new Uint8Array([255, 1, 2]));
    expect(await rawClosed).toBe(1003);

    a.doc.getMap("nodes").set("after", true);
    await waitFor(() => b.doc.getMap("nodes").get("after") === true);
    expect(b.wsconnected).toBe(true);
  });

  it("closes an oversized frame with 1009 and keeps serving", async () => {
    const { port } = await startServer();
    const raw = rawClient(port, "/r-big");
    await opened(raw);
    const rawClosed = closed(raw);
    raw.send(new Uint8Array(5 * 1024 * 1024 + 1));
    expect(await rawClosed).toBe(1009);

    const health = await fetch(`http://localhost:${port}/health`);
    expect(await health.text()).toBe("ok");
  });
});

describe("room lifecycle", () => {
  it("drops an idle room after roomIdleMs", async () => {
    const { port, rooms } = await startServer({ roomIdleMs: 50 });
    const a = connect(port, "r-idle");
    await synced(a);
    expect(rooms.size).toBe(1);

    a.destroy();
    await waitFor(() => rooms.size === 0, 1000);
  });

  it("keeps the same Room when a client rejoins within the idle delay", async () => {
    const { port, rooms } = await startServer({ roomIdleMs: 300 });
    const a = connect(port, "r-rejoin");
    await synced(a);
    const room = rooms.get("r-rejoin");
    expect(room.conns.size).toBe(1);

    a.destroy();
    await waitFor(() => room.conns.size === 0);
    const c = connect(port, "r-rejoin");
    await synced(c);

    await new Promise((r) => setTimeout(r, 400));
    expect(rooms.size).toBe(1);
    expect(rooms.get("r-rejoin")).toBe(room);
    expect(room.conns.size).toBe(1);
  });
});
