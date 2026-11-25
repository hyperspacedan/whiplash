import type { Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import { Awareness } from "y-protocols/awareness";
import { MemoryStore } from "./persistence/store.js";
import {
  encodeAwareness,
  encodeDocUpdate,
  encodeSyncStep1,
  messageAwareness,
} from "./protocol.js";
import {
  CLOSE_RATE_LIMITED,
  CLOSE_TRY_AGAIN,
  CLOSE_UNSUPPORTED,
  createWsServer,
} from "./server.js";

type WsServer = Awaited<ReturnType<typeof createWsServer>>;

const MIB = 1024 * 1024;
/** The code a client sees when the server terminates without a close frame. */
const ABNORMAL_CLOSURE = 1006;

const servers = new Set<WsServer>();
const sockets = new Set<WebSocket>();

afterEach(async () => {
  vi.useRealTimers();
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

function rawClient(port: number, room: string): WebSocket {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/${room}`);
  socket.on("error", () => {});
  sockets.add(socket);
  return socket;
}

function opened(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("close", (code) => reject(new Error(`closed ${code}`)));
  });
}

/** Resolves once the server has sent its first message (the room is live). */
function firstMessage(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("message", () => resolve());
    socket.once("close", (code) => reject(new Error(`closed ${code}`)));
  });
}

function closed(socket: WebSocket): Promise<number> {
  return new Promise((resolve) => socket.once("close", (code) => resolve(code)));
}

/** Waits in real time, without timers, so it works while setTimeout is faked. */
async function realDelay(ms: number): Promise<void> {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    await new Promise((r) => setImmediate(r));
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const end = performance.now() + timeoutMs;
  while (!predicate()) {
    if (performance.now() > end) throw new Error("waitFor timed out");
    await new Promise((r) => setImmediate(r));
  }
}

/** An update that inserts `bytes` characters of text under `key`. */
function textUpdate(key: string, bytes: number): Uint8Array {
  const doc = new Y.Doc();
  doc.getText(key).insert(0, "x".repeat(bytes));
  const update = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}

/**
 * An awareness message setting a small state for each [clientId, clock], or
 * removing the id (a null state) when the third element is "remove".
 */
function awarenessMessage(
  entries: [number, number, "remove"?][],
): Uint8Array {
  const update = encoding.createEncoder();
  encoding.writeVarUint(update, entries.length);
  for (const [clientId, clock, remove] of entries) {
    encoding.writeVarUint(update, clientId);
    encoding.writeVarUint(update, clock);
    const state = remove ? null : { user: `u${clientId}` };
    encoding.writeVarString(update, JSON.stringify(state));
  }
  const message = encoding.createEncoder();
  encoding.writeVarUint(message, messageAwareness);
  encoding.writeVarUint8Array(message, encoding.toUint8Array(update));
  return encoding.toUint8Array(message);
}

describe("message rate", () => {
  it("closes the 21st message in the same instant with 4429", async () => {
    const server = await startServer({
      limits: { msgRate: 10, msgBurst: 20 },
      now: () => 0,
    });
    const a = rawClient(server.port, "rate");
    await firstMessage(a);
    const code = closed(a);
    for (let i = 0; i < 21; i++) a.send(encodeDocUpdate(textUpdate(`k${i}`, 1)));
    expect(await code).toBe(CLOSE_RATE_LIMITED);
    const doc = server.rooms.get("rate").doc;
    expect(doc.getText("k19").length).toBe(1);
    expect(doc.getText("k20").length).toBe(0);
  });
});

describe("byte rate", () => {
  it("closes a message larger than the byte burst with 4429", async () => {
    const server = await startServer({
      limits: { byteRate: 100, byteBurst: 1000 },
      now: () => 0,
    });
    const a = rawClient(server.port, "bytes");
    await firstMessage(a);
    const code = closed(a);
    a.send(encodeDocUpdate(textUpdate("big", 2000)));
    expect(await code).toBe(CLOSE_RATE_LIMITED);
    expect(server.rooms.get("bytes").doc.getText("big").length).toBe(0);
  });
});

describe("default limits fit real use", () => {
  it("never closes a 30 s drag of 30 awareness and 60 doc updates per second", async () => {
    let t = 0;
    const server = await startServer({ now: () => t });
    const a = rawClient(server.port, "drag");
    await firstMessage(a);
    let received = 0;
    a.on("message", () => received++);
    let closeCode: number | null = null;
    a.on("close", (code) => (closeCode = code));

    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    const nodes = doc.getMap("nodes");
    doc.on("update", (update: Uint8Array) => a.send(encodeDocUpdate(update)));

    // 300 ticks of 100 ms: 3 cursor moves and 6 node moves each.
    for (let tick = 0; tick < 300; tick++) {
      for (let i = 0; i < 3; i++) {
        awareness.setLocalStateField("cursor", { x: tick, y: i });
        a.send(encodeAwareness(awareness, [doc.clientID]));
      }
      for (let i = 0; i < 6; i++) nodes.set("n1", { x: tick, y: i });
      // The server echoes each one, so this waits until it has handled the tick.
      const expected = (tick + 1) * 9;
      await waitFor(() => received >= expected || closeCode !== null);
      expect(closeCode).toBeNull();
      t += 100;
    }
    expect(a.readyState).toBe(WebSocket.OPEN);
    awareness.destroy();
    doc.destroy();
  }, 30_000);

  /** Just under the 4 MiB room cap, which the update must also fit. */
  const nearlyFourMiB = 4 * MIB - 1024;

  it("accepts a single 4 MiB doc update on a live room", async () => {
    const server = await startServer();
    const a = rawClient(server.port, "import");
    await firstMessage(a);
    const update = textUpdate("t", nearlyFourMiB);
    expect(update.length).toBeGreaterThan(4 * MIB - 1100);
    a.send(encodeDocUpdate(update));
    const doc = server.rooms.get("import").doc;
    await waitFor(() => doc.getText("t").length === nearlyFourMiB);
    expect(a.readyState).toBe(WebSocket.OPEN);
  });

  it("accepts a single 4 MiB doc update queued while the room loads", async () => {
    const store = new MemoryStore();
    store.loadDelayMs = 300;
    const server = await startServer({ store });
    const a = rawClient(server.port, "import");
    await opened(a);
    expect(server.rooms.get("import").state).toBe("loading");
    a.send(encodeDocUpdate(textUpdate("t", nearlyFourMiB)));
    const room = server.rooms.get("import");
    await waitFor(() => room.doc.getText("t").length === nearlyFourMiB);
    expect(a.readyState).toBe(WebSocket.OPEN);
  });
});

describe("pre-load queue bytes", () => {
  it("closes a connection that queues more than maxQueuedBytes with 1013", async () => {
    const store = new MemoryStore();
    store.loadDelayMs = 300;
    const server = await startServer({ store, limits: { maxQueuedBytes: 1024 } });
    const a = rawClient(server.port, "q");
    await opened(a);
    const code = closed(a);
    a.send(encodeDocUpdate(textUpdate("one", 600)));
    a.send(encodeDocUpdate(textUpdate("two", 600)));
    expect(await code).toBe(CLOSE_TRY_AGAIN);
  });

  it("closes the connection that crosses maxQueuedBytesTotal with 1013", async () => {
    const store = new MemoryStore();
    store.loadDelayMs = 300;
    const server = await startServer({
      store,
      limits: { maxQueuedBytesTotal: 2048 },
    });
    const a = rawClient(server.port, "q");
    const b = rawClient(server.port, "q");
    await Promise.all([opened(a), opened(b)]);
    let aClosed = false;
    a.on("close", () => (aClosed = true));
    a.send(encodeDocUpdate(textUpdate("a", 1500)));
    await realDelay(50);
    const code = closed(b);
    b.send(encodeDocUpdate(textUpdate("b", 1000)));
    expect(await code).toBe(CLOSE_TRY_AGAIN);
    const room = server.rooms.get("q");
    await waitFor(() => room.doc.getText("a").length === 1500);
    expect(aClosed).toBe(false);
    expect(room.doc.getText("b").length).toBe(0);
  });

  it("gives queued bytes back when the queue drains or the connection closes", async () => {
    const store = new MemoryStore();
    store.loadDelayMs = 200;
    const server = await startServer({
      store,
      limits: { maxQueuedBytesTotal: 2048 },
    });
    // Drains: queued, then applied once the room loads.
    const a = rawClient(server.port, "drain");
    await opened(a);
    a.send(encodeDocUpdate(textUpdate("a", 1500)));
    const drained = server.rooms.get("drain");
    await waitFor(() => drained.doc.getText("a").length === 1500);

    // Closes: queued, then the client leaves while the room is loading.
    const b = rawClient(server.port, "leave");
    await opened(b);
    b.send(encodeDocUpdate(textUpdate("b", 1500)));
    await realDelay(50);
    const left = server.rooms.get("leave");
    b.close();
    await waitFor(() => left.conns.size === 0);

    const c = rawClient(server.port, "again");
    await opened(c);
    c.send(encodeDocUpdate(textUpdate("c", 1500)));
    const again = server.rooms.get("again");
    await waitFor(() => again.doc.getText("c").length === 1500);
    expect(c.readyState).toBe(WebSocket.OPEN);
  });
});

describe("awareness client ids", () => {
  it("closes a connection that sends 3 client ids over a cap of 2 with 1003", async () => {
    const server = await startServer({ limits: { maxAwarenessIds: 2 } });
    const a = rawClient(server.port, "aw");
    await firstMessage(a);
    const code = closed(a);
    a.send(awarenessMessage([[1, 1], [2, 1], [3, 1]]));
    expect(await code).toBe(CLOSE_UNSUPPORTED);
    expect(server.rooms.get("aw").awareness.getStates().size).toBe(0);
  });

  it("allows the cap, and counts ids across messages", async () => {
    const server = await startServer({ limits: { maxAwarenessIds: 2 } });
    const a = rawClient(server.port, "aw");
    await firstMessage(a);
    const states = server.rooms.get("aw").awareness.getStates();
    a.send(awarenessMessage([[1, 1], [2, 1]]));
    await waitFor(() => states.size === 2);
    // Updating an id it already controls adds nothing.
    a.send(awarenessMessage([[1, 2]]));
    await realDelay(50);
    expect(a.readyState).toBe(WebSocket.OPEN);
    const code = closed(a);
    a.send(awarenessMessage([[3, 1]]));
    expect(await code).toBe(CLOSE_UNSUPPORTED);
  });

  it("does not count another connection's ids that a client echoes back", async () => {
    const server = await startServer({ limits: { maxAwarenessIds: 1 } });
    const a = rawClient(server.port, "echo");
    const b = rawClient(server.port, "echo");
    await Promise.all([firstMessage(a), firstMessage(b)]);
    const states = server.rooms.get("echo").awareness.getStates();
    a.send(awarenessMessage([[1, 1]]));
    await waitFor(() => states.size === 1);
    b.send(awarenessMessage([[1, 1], [2, 1]]));
    await waitFor(() => states.size === 2);
    expect(b.readyState).toBe(WebSocket.OPEN);
  });
});

describe("awareness client ids re-added after removal", () => {
  it("still counts them, so new ids past the cap close 1003", async () => {
    const server = await startServer({ limits: { maxAwarenessIds: 2 } });
    const a = rawClient(server.port, "readd");
    await firstMessage(a);
    const states = server.rooms.get("readd").awareness.getStates();
    a.send(awarenessMessage([[1, 1], [2, 1]]));
    await waitFor(() => states.size === 2);
    a.send(awarenessMessage([[1, 2, "remove"], [2, 2, "remove"]]));
    await waitFor(() => states.size === 0);
    a.send(awarenessMessage([[1, 3], [2, 3]]));
    await waitFor(() => states.size === 2);
    expect(a.readyState).toBe(WebSocket.OPEN);
    const code = closed(a);
    a.send(awarenessMessage([[3, 1]]));
    expect(await code).toBe(CLOSE_UNSUPPORTED);
    expect(states.has(3)).toBe(false);
  });

  it("removes them when the connection closes", async () => {
    const server = await startServer();
    const a = rawClient(server.port, "ghost");
    const b = rawClient(server.port, "ghost");
    await Promise.all([firstMessage(a), firstMessage(b)]);
    const room = server.rooms.get("ghost");
    const states = room.awareness.getStates();
    a.send(awarenessMessage([[1, 1]]));
    await waitFor(() => states.size === 1);
    a.send(awarenessMessage([[1, 2, "remove"]]));
    await waitFor(() => states.size === 0);
    a.send(awarenessMessage([[1, 3]]));
    await waitFor(() => states.size === 1);
    a.close();
    await waitFor(() => room.conns.size === 1);
    expect(states.has(1)).toBe(false);
  });
});

describe("outbound backlog", () => {
  it("stops applying a loading room's queued messages once it terminates", async () => {
    let backlog = 0;
    const store = new MemoryStore();
    store.loadDelayMs = 200;
    const server = await startServer({
      store,
      limits: { maxBacklogBytes: 1000 },
      backlogBytes: () => backlog,
    });
    const a = rawClient(server.port, "drain");
    await opened(a);
    const code = closed(a);
    a.send(encodeDocUpdate(textUpdate("queued", 5)));
    await realDelay(50);
    // The initial state sent once the room loads trips the cap.
    backlog = 1001;
    expect(await code).toBe(ABNORMAL_CLOSURE);
    const room = server.rooms.get("drain");
    await realDelay(50);
    expect(room.doc.getText("queued").length).toBe(0);
  });

  it("terminates a connection whose backlog is over the cap at a send", async () => {
    let backlog = 0;
    const server = await startServer({
      limits: { maxBacklogBytes: 1000 },
      backlogBytes: () => backlog,
    });
    const a = rawClient(server.port, "slow");
    await firstMessage(a);
    backlog = 1001;
    const code = closed(a);
    // Sync step 1 makes the server send step 2 back.
    a.send(encodeSyncStep1(new Y.Doc()));
    expect(await code).toBe(ABNORMAL_CLOSURE);
  });

  it("terminates a connection whose backlog is over the cap at a heartbeat", async () => {
    let backlog = 1000;
    const server = await startServer({
      heartbeatMs: 50,
      limits: { maxBacklogBytes: 1000 },
      backlogBytes: () => backlog,
    });
    const a = rawClient(server.port, "slow");
    await firstMessage(a);
    let closeCode: number | null = null;
    a.on("close", (code) => (closeCode = code));
    // At the cap is allowed, across several heartbeats.
    await realDelay(200);
    expect(closeCode).toBeNull();
    backlog = 1001;
    await waitFor(() => closeCode !== null);
    expect(closeCode).toBe(ABNORMAL_CLOSURE);
  });
});

describe("after a rejection", () => {
  /** Stops the client reading, so it never answers the server's close frame. */
  function deafen(socket: WebSocket): void {
    (socket as unknown as { _socket: Socket })._socket.pause();
  }

  it("ignores later messages after a 1003 and terminates after 1 s", async () => {
    const lines: string[] = [];
    const server = await startServer({ log: (line) => lines.push(line) });
    const a = rawClient(server.port, "bad");
    await firstMessage(a);
    const room = server.rooms.get("bad");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    deafen(a);
    a.send(new Uint8Array([9]));
    a.send(encodeDocUpdate(textUpdate("after", 5)));
    await waitFor(() => lines.some((l) => l.includes("closing a connection")));
    await realDelay(100);
    expect(room.doc.getText("after").length).toBe(0);
    expect(room.conns.size).toBe(1);

    await vi.advanceTimersByTimeAsync(999);
    await realDelay(50);
    expect(room.conns.size).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await waitFor(() => room.conns.size === 0);
  });

  it("ignores later messages after a 4429, even once the bucket refills", async () => {
    let t = 0;
    const lines: string[] = [];
    const server = await startServer({
      log: (line) => lines.push(line),
      limits: { msgRate: 10, msgBurst: 1 },
      now: () => t,
    });
    const a = rawClient(server.port, "flood");
    await firstMessage(a);
    const room = server.rooms.get("flood");
    deafen(a);
    a.send(encodeDocUpdate(textUpdate("one", 1)));
    a.send(encodeDocUpdate(textUpdate("two", 1)));
    await waitFor(() => lines.some((l) => l.includes("closing a connection")));
    t += 10_000;
    a.send(encodeDocUpdate(textUpdate("three", 1)));
    await realDelay(100);
    expect(room.doc.getText("one").length).toBe(1);
    expect(room.doc.getText("two").length).toBe(0);
    expect(room.doc.getText("three").length).toBe(0);
  });
});

describe("rejection log", () => {
  it("writes at most one closing line per second for a flood of bad frames", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const lines: string[] = [];
    const server = await startServer({ log: (line) => lines.push(line) });
    const clients = Array.from({ length: 10 }, () =>
      rawClient(server.port, "flood"),
    );
    await Promise.all(clients.map(firstMessage));
    const codes = Promise.all(clients.map(closed));
    // 50 bad frames: 5 from each of 10 connections.
    for (let i = 0; i < 5; i++) {
      for (const c of clients) c.send(new Uint8Array([9]));
    }
    expect(await codes).toEqual(Array(10).fill(CLOSE_UNSUPPORTED));
    expect(lines.filter((l) => l.includes("closing a connection"))).toHaveLength(1);

    vi.setSystemTime(Date.now() + 1001);
    const late = rawClient(server.port, "flood");
    await firstMessage(late);
    const code = closed(late);
    late.send(new Uint8Array([9]));
    expect(await code).toBe(CLOSE_UNSUPPORTED);
    const closing = lines.filter((l) => l.includes("closing a connection"));
    expect(closing).toHaveLength(2);
    expect(lines).toContain("ws-server: suppressed 9 log lines");
  });
});
