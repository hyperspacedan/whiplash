import net from "node:net";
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
const netSockets = new Set<net.Socket>();

afterEach(async () => {
  for (const s of netSockets) s.destroy();
  netSockets.clear();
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
  const server = await createWsServer({ port: 0, log: () => {}, ...opts });
  servers.add(server);
  return server;
}

/**
 * Sends a raw WebSocket upgrade request with the given request target over a
 * plain TCP socket, and collects every byte the server sends back. The socket
 * never answers a close frame.
 */
function rawHandshake(
  port: number,
  target: string,
): { socket: net.Socket; received: () => Buffer; ended: Promise<void> } {
  const chunks: Buffer[] = [];
  const socket = net.connect(port, "127.0.0.1", () => {
    socket.write(
      `GET ${target} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\n` +
        `Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`,
    );
  });
  netSockets.add(socket);
  socket.on("data", (d) => chunks.push(d));
  socket.on("error", () => {});
  const ended = new Promise<void>((resolve) => socket.once("close", () => resolve()));
  return { socket, received: () => Buffer.concat(chunks), ended };
}

/** The close code of the first frame after the HTTP response head, if it is a close frame. */
function closeCodeAfterHandshake(bytes: Buffer): number | null {
  const headEnd = bytes.indexOf("\r\n\r\n");
  if (headEnd < 0) return null;
  // Skips data frames (the refusal message precedes the close); server frames are unmasked.
  let frame = bytes.subarray(headEnd + 4);
  while (frame.length >= 2 && frame[0] !== 0x88) {
    const len = frame[1] & 0x7f;
    const [header, size] = len === 126 ? [4, frame.length >= 4 ? frame.readUInt16BE(2) : Infinity] : [2, len];
    if (frame.length < header + size) return null;
    frame = frame.subarray(header + size);
  }
  if (frame.length < 4 || frame[0] !== 0x88) return null;
  return frame.readUInt16BE(2);
}

function timerCount(): number {
  return process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;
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
  it("answers GET /health with 200 JSON and anything else with 404", async () => {
    const { port } = await startServer();
    const health = await fetch(`http://localhost:${port}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, persistence: "disabled", rooms: 0 });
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

  it("survives an unparseable request target and closes it with 4400", async () => {
    const { port, rooms } = await startServer();
    const raw = rawHandshake(port, "http://[");
    await waitFor(() => closeCodeAfterHandshake(raw.received()) !== null);

    expect(raw.received().toString("latin1")).toMatch(/^HTTP\/1\.1 101 /);
    expect(closeCodeAfterHandshake(raw.received())).toBe(4400);
    expect(rooms.size).toBe(0);
    const health = await fetch(`http://localhost:${port}/health`);
    expect(await health.json()).toEqual({ ok: true, persistence: "disabled", rooms: 0 });
  });

  it("logs the room and reason, never the bytes, when it closes a client", async () => {
    const lines: string[] = [];
    const { port } = await startServer({ log: (line) => lines.push(line) });
    const raw = rawClient(port, "/r-log");
    await opened(raw);
    const rawClosed = closed(raw);
    raw.send(new Uint8Array([255, 1, 2]));
    expect(await rawClosed).toBe(1003);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("r-log");
    expect(lines[0]).toContain("Unknown message type");
    expect(lines[0]).not.toMatch(/255,\s*1,\s*2|ff0102/i);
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
    expect(((await health.json()) as { ok: boolean }).ok).toBe(true);
  });
});

describe("shutdown", () => {
  it("rejects connections that arrive mid-close, and close() still resolves", async () => {
    const server = await startServer();
    // Completes the handshake but never answers the close frame, which
    // holds close() in its grace window.
    const stubborn = rawHandshake(server.port, "/r-close");
    await waitFor(() => server.rooms.size === 1);

    let resolved = false;
    const closing = server.close().then(() => {
      resolved = true;
    });
    await new Promise((r) => setTimeout(r, 100));

    const late = rawClient(server.port, "/r-close");
    const lateOutcome = await new Promise<string>((resolve) => {
      late.once("open", () => resolve("open"));
      late.once("error", () => resolve("rejected"));
    });
    expect(lateOutcome).toBe("rejected");

    await closing;
    expect(resolved).toBe(true);
    expect(server.rooms.size).toBe(0);
    await stubborn.ended;
  });

  it("leaks no timers when listen fails", async () => {
    const taken = await startServer();
    const before = timerCount();

    await expect(
      createWsServer({ port: taken.port, log: () => {} }),
    ).rejects.toMatchObject({ code: "EADDRINUSE" });

    expect(timerCount()).toBe(before);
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

describe("origin allowlist", () => {
  it("closes a disallowed or missing Origin with 4403 and accepts an allowed one", async () => {
    const { port, rooms } = await startServer({
      allowedOrigins: ["http://ok.test"],
    });
    const bad = rawClient(port, "/r-origin", {
      headers: { Origin: "http://bad.test" },
    });
    expect(await closed(bad)).toBe(4403);
    const none = rawClient(port, "/r-origin");
    expect(await closed(none)).toBe(4403);
    expect(rooms.size).toBe(0);

    const good = rawClient(port, "/r-origin-ok", {
      headers: { Origin: "http://ok.test" },
    });
    const first = await new Promise<Buffer>((resolve, reject) => {
      good.once("message", (d) => resolve(d as Buffer));
      good.once("error", reject);
    });
    expect(first.length).toBeGreaterThan(0);
    expect(rooms.size).toBe(1);
  });
});

describe("a rejected connection that sends a malformed frame", () => {
  // A masked frame with the reserved opcode 3: ws's receiver emits 'error' on it.
  const INVALID_FRAME = Buffer.from([0x83, 0x80, 1, 2, 3, 4]);

  it.each([
    ["a foreign origin (4403)", "/r-bad", { headers: { Origin: "http://bad.test" } }, 4403],
    ["an invalid room (4400)", "/bad%20room", { headers: { Origin: "http://ok.test" } }, 4400],
  ] as const)("does not crash the server: %s", async (_label, path, opts, code) => {
    const { port } = await startServer({ allowedOrigins: ["http://ok.test"] });
    const bad = rawClient(port, path, opts);
    bad.on("error", () => {});
    const badClosed = closed(bad);
    bad.once("open", () => {
      (bad as unknown as { _socket: net.Socket })._socket.write(INVALID_FRAME);
    });
    expect([code, 1002, 1006]).toContain(await badClosed);
    // Give the server's receiver time to process the frame.
    await new Promise((r) => setTimeout(r, 50));

    const health = await fetch(`http://localhost:${port}/health`);
    expect(health.status).toBe(200);
    await health.text();
    const good = rawClient(port, "/r-good", { headers: { Origin: "http://ok.test" } });
    await new Promise<void>((resolve, reject) => {
      good.once("message", () => resolve());
      good.once("error", reject);
    });
  });
});

describe("health during shutdown", () => {
  it("answers 503 once close() has begun", async () => {
    const server = await startServer();
    // A client that never answers the close handshake holds the drain open.
    const stubborn = new WebSocket(`ws://localhost:${server.port}/r-hold`);
    sockets.add(stubborn);
    await new Promise((r) => stubborn.once("open", r));
    stubborn.pause();

    // A request already begun is not idle, so close() leaves its connection
    // open (relies on Node's http server closeIdleConnections() semantics).
    const socket = net.connect(server.port, "127.0.0.1");
    netSockets.add(socket);
    await new Promise((r) => socket.once("connect", r));
    const chunks: Buffer[] = [];
    socket.on("data", (c: Buffer) => chunks.push(c));
    const ended = new Promise((r) => socket.once("close", r));
    socket.write("GET /health HTTP/1.1\r\nHost: x\r\n");
    await new Promise((r) => setTimeout(r, 50));

    const closing = server.close();
    socket.write("\r\n");
    await ended;
    const response = Buffer.concat(chunks).toString();
    expect(response.startsWith("HTTP/1.1 503")).toBe(true);
    expect(response).toContain('{"ok":false,"closing":true}');
    await closing;
  });
});
