import http from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { type RawData, WebSocket, WebSocketServer } from "ws";
import { removeAwarenessStates } from "y-protocols/awareness";
import {
  encodeAwareness,
  encodeRefusal,
  encodeSyncStep1,
  handleMessage,
  onSend,
  parseRoomFromPath,
  send,
} from "./protocol.js";
import { SHUTDOWN_FLUSH_MS, SHUTDOWN_SETTLE_MS } from "./persistence/saver.js";
import type { BoardStore } from "./persistence/store.js";
import { clientIp, ipBucket, isOriginAllowed } from "./admission.js";
import { DEFAULT_LIMITS, type Limits } from "./limits.js";
import { createRateLimitedLog } from "./rateLog.js";
import { createTokenBucket } from "./tokenBucket.js";
import { type Room, RoomRegistry, RoomTooLargeError } from "./rooms.js";

export const MAX_PAYLOAD = 5 * 1024 * 1024;
export const HEARTBEAT_MS = 30_000;
/**
 * How long close() waits for a client's close handshake before terminating
 * it; also how long a rejected connection gets to close.
 */
const CLOSE_GRACE_MS = 1000;
/** Longest error reason written to the log. */
const MAX_REASON_LENGTH = 200;

export const CLOSE_INVALID_ROOM = 4400;
export const CLOSE_UNSUPPORTED = 1003;
export const CLOSE_GOING_AWAY = 1001;
/** The Origin header is not on the allowlist. */
export const CLOSE_ORIGIN_NOT_ALLOWED = 4403;
/** The connection exceeded its message or byte rate. */
export const CLOSE_RATE_LIMITED = 4429;
/** A connection, room or per-IP cap is full. */
export const CLOSE_TOO_MANY_CONNECTIONS = 4430;
/** The server is over a memory-protection cap; retry later. */
export const CLOSE_BUSY = 4503;
/** A room would grow past its size cap. */
export const CLOSE_ROOM_TOO_LARGE = 4413;
/** Retryable: a room's load failed or timed out, or its pre-load queue overflowed. */
export const CLOSE_TRY_AGAIN = 1013;

/** Most messages one connection may send while its room is still loading. */
export const MAX_QUEUED_MESSAGES = 256;

/** The window maxNewRoomsPerIpPerMin counts over. */
const NEW_ROOM_WINDOW_MS = 60_000;

export interface WsServerOptions {
  /** `0` picks a free port. */
  port: number;
  roomIdleMs?: number;
  heartbeatMs?: number;
  /** Receives one short line per rejected message or failed load. Defaults to console.warn. */
  log?: (line: string) => void;
  /** Absent or null: every room runs in memory, unpersisted. The server closes it on close(). */
  store?: BoardStore | null;
  loadTimeoutMs?: number;
  saveDebounceMs?: number;
  saveMaxWaitMs?: number;
  /** Cap on a room's encoded size; tests lower it. */
  maxRoomBytes?: number;
  /** How long close() waits for dirty rooms to save. */
  shutdownFlushMs?: number;
  /** How long close() then waits for saves still in flight. */
  shutdownSettleMs?: number;
  /** Overrides for DEFAULT_LIMITS. */
  limits?: Partial<Limits>;
  /** Allowed Origin header values; absent or null allows every origin. */
  allowedOrigins?: string[] | null;
  /** Environment read by clientIp (TRUSTED_IP_HEADER, RENDER) and for WS_LOG_UPGRADES. */
  env?: NodeJS.ProcessEnv;
  /** Reported by /health. */
  persistence?: "postgres" | "pglite" | "disabled";
  /** A connection's unsent bytes, checked against maxBacklogBytes and summed against maxBacklogBytesTotal; tests stub it. */
  backlogBytes?: (conn: WebSocket) => number;
  /** Milliseconds clock for the per-connection rate limits; tests inject one. */
  now?: () => number;
}

export interface WsServer {
  port: number;
  rooms: RoomRegistry;
  httpServer: http.Server;
  /**
   * Stops accepting, drains connections, flushes dirty rooms, waits out
   * (or abandons) saves still in flight, then closes the store. `fast`
   * skips the rest of the close grace (sockets are terminated); the flush
   * still runs to its deadline. Repeated calls share one shutdown.
   */
  close(options?: { fast?: boolean }): Promise<void>;
}

function byteLength(data: RawData): number {
  if (Array.isArray(data)) return data.reduce((n, b) => n + b.length, 0);
  return data.byteLength;
}

function toBytes(data: RawData): Uint8Array {
  if (Array.isArray(data)) return Buffer.concat(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return data;
}

/** The room named by an upgrade request's target, or null if there is none. */
function roomFromRequest(req: http.IncomingMessage): string | null {
  try {
    return parseRoomFromPath(
      new URL(req.url ?? "/", "http://localhost").pathname,
    );
  } catch {
    return null;
  }
}

function describeError(err: unknown): string {
  const reason = err instanceof Error ? err.message : "unknown error";
  return reason.slice(0, MAX_REASON_LENGTH);
}

export async function createWsServer({
  port,
  roomIdleMs,
  heartbeatMs = HEARTBEAT_MS,
  log = (line) => console.warn(line),
  store = null,
  loadTimeoutMs,
  saveDebounceMs,
  saveMaxWaitMs,
  maxRoomBytes,
  shutdownFlushMs = SHUTDOWN_FLUSH_MS,
  shutdownSettleMs = SHUTDOWN_SETTLE_MS,
  limits: limitOverrides,
  allowedOrigins = null,
  env = process.env,
  persistence = "disabled",
  backlogBytes = (conn) => conn.bufferedAmount,
  now: rateClock,
}: WsServerOptions): Promise<WsServer> {
  const limits: Limits = { ...DEFAULT_LIMITS, ...limitOverrides };
  /** For "closing a connection" lines, so a flood of bad clients can't fill the log. */
  const closeLog = createRateLimitedLog(log);
  const rooms = new RoomRegistry({
    idleMs: roomIdleMs,
    maxRooms: limits.maxRooms,
    store,
    loadTimeoutMs,
    saveDebounceMs,
    saveMaxWaitMs,
    maxRoomBytes,
    log,
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
  /** Whether each connection has answered the last heartbeat ping. */
  const alive = new WeakMap<WebSocket, boolean>();
  let closing: Promise<void> | null = null;
  /** Set by close({ fast: true }): sockets are terminated without a grace. */
  let fast = false;
  // Per-IP state is keyed by ipBucket(), so an IPv6 /64 counts as one IP.
  /** Open connections per client IP. */
  const connsPerIp = new Map<string, number>();
  /** Per client IP: the rooms it has open connections in, with how many. */
  const roomsPerIp = new Map<string, Map<string, number>>();
  /** When each client IP created its recent rooms, oldest first. */
  const newRoomTimes = new Map<string, number[]>();
  /** Connections being closed by the server; their later messages are ignored. */
  const rejected = new WeakSet<WebSocket>();
  /** Bytes queued while rooms load, across every connection. */
  let queuedBytesTotal = 0;

  const logUpgrades = env.WS_LOG_UPGRADES === "1";

  const server = http.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      if (closing) {
        res.writeHead(503, {
          "Content-Type": "application/json",
          Connection: "close",
        });
        res.end(JSON.stringify({ ok: false, closing: true }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, persistence, rooms: rooms.size }));
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  });

  server.on("upgrade", (req, socket, head) => {
    if (closing) {
      socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      // Destroys once the response is written, so it reaches the client.
      (socket as Socket).destroySoon();
      return;
    }
    const roomId = roomFromRequest(req);
    const originOk = isOriginAllowed(req.headers.origin, allowedOrigins);
    const ip = ipBucket(clientIp(req, env));
    // A deploy diagnostic: shows whether upgrades reach this process at all. Never the client address.
    const roomLabel = roomId ?? "(invalid)";
    if (logUpgrades) {
      const verdict = originOk
        ? "allowed"
        : `rejected (${JSON.stringify(req.headers.origin ?? null).slice(0, 200)})`;
      log(`ws-server: upgrade received: room ${roomLabel}, origin ${verdict}`);
    }
    wss.handleUpgrade(req, socket, head, (conn) => {
      if (logUpgrades) log(`ws-server: upgrade completed: room ${roomLabel}`);
      // First, before any rejection: ws emits 'error' for a protocol
      // violation (e.g. an invalid or oversized frame), and an unhandled one
      // would crash the process. ws then closes the socket itself; cleanup
      // happens on 'close'.
      conn.on("error", () => {});
      if (closing) {
        send(conn, encodeRefusal(CLOSE_GOING_AWAY, "server shutting down"));
        conn.close(CLOSE_GOING_AWAY, "server shutting down");
        return;
      }
      // Accepted first so the client sees a close code, not an HTTP error.
      if (!originOk) {
        rejectConn(conn, CLOSE_ORIGIN_NOT_ALLOWED, "origin not allowed");
        return;
      }
      if (roomId === null) {
        rejectConn(conn, CLOSE_INVALID_ROOM, "invalid room");
        return;
      }
      const room = admit(conn, ip, roomId);
      if (room) setupConnection(conn, ip, room);
    });
  });

  /** Runs the capacity checks in order; closes the connection and returns null if one fails. */
  function admit(conn: WebSocket, ip: string, roomId: string): Room | null {
    if ((connsPerIp.get(ip) ?? 0) >= limits.maxConnsPerIp) {
      rejectConn(conn, CLOSE_TOO_MANY_CONNECTIONS, "too many connections");
      return null;
    }
    // So one IP can't hold every room slot and lock everyone else out.
    const held = roomsPerIp.get(ip);
    if (!held?.has(roomId) && (held?.size ?? 0) >= limits.maxRoomsPerIp) {
      rejectConn(conn, CLOSE_BUSY, "server busy");
      return null;
    }
    if (totalBacklog(conn) > limits.maxBacklogBytesTotal) {
      rejectConn(conn, CLOSE_BUSY, "server busy");
      return null;
    }
    const isNew = !rooms.has(roomId);
    const now = Date.now();
    // Probed first, so a rate-limited attempt neither loads a room nor
    // evicts one, while a full registry still answers 4503 ahead of 4429.
    if (
      isNew &&
      rooms.canAdmit(roomId) &&
      recentNewRooms(ip, now).length >= limits.maxNewRoomsPerIpPerMin
    ) {
      rejectConn(conn, CLOSE_RATE_LIMITED, "rate limited");
      return null;
    }
    const room = rooms.admit(roomId);
    if (room === null) {
      rejectConn(conn, CLOSE_BUSY, "server busy");
      return null;
    }
    if (isNew) newRoomTimes.set(ip, [...recentNewRooms(ip, now), now]);
    if (room.conns.size >= limits.maxConnsPerRoom) {
      rejectConn(conn, CLOSE_BUSY, "server busy");
      return null;
    }
    return room;
  }

  /**
   * Closes `conn`, ignores anything it sends from now on, and terminates it
   * if the client hasn't completed the close within CLOSE_GRACE_MS.
   */
  function rejectConn(conn: WebSocket, code: number, reason: string): void {
    rejected.add(conn);
    send(conn, encodeRefusal(code, reason));
    conn.close(code, reason);
    const force = setTimeout(() => conn.terminate(), CLOSE_GRACE_MS);
    force.unref();
    conn.once("close", () => clearTimeout(force));
  }

  /** Terminates `conn` if its unsent bytes are over the cap; returns whether it did. */
  function overBacklog(conn: WebSocket): boolean {
    const bytes = backlogBytes(conn);
    if (bytes <= limits.maxBacklogBytes) return false;
    closeLog(
      `ws-server: closing a connection: ${bytes} bytes unsent, over ${limits.maxBacklogBytes}`,
    );
    // So a pending pre-load drain stops applying its queued messages.
    rejected.add(conn);
    conn.terminate();
    return true;
  }

  /** Unsent bytes across every connection but the one being admitted. */
  function totalBacklog(incoming: WebSocket): number {
    let total = 0;
    for (const conn of wss.clients) {
      if (conn !== incoming) total += backlogBytes(conn);
    }
    return total;
  }

  /** The IP's room creations within the window, pruned of older ones. */
  function recentNewRooms(ip: string, now: number): number[] {
    const times = (newRoomTimes.get(ip) ?? []).filter(
      (t) => now - t < NEW_ROOM_WINDOW_MS,
    );
    if (times.length === 0) newRoomTimes.delete(ip);
    else newRoomTimes.set(ip, times);
    return times;
  }

  function setupConnection(conn: WebSocket, ip: string, room: Room): void {
    // Registered at once, so release() and awareness cleanup work even for
    // a connection that leaves while the room is still loading.
    room.conns.set(conn, new Set());
    connsPerIp.set(ip, (connsPerIp.get(ip) ?? 0) + 1);
    const held = roomsPerIp.get(ip) ?? new Map<string, number>();
    held.set(room.id, (held.get(room.id) ?? 0) + 1);
    roomsPerIp.set(ip, held);
    alive.set(conn, true);
    onSend(conn, () => overBacklog(conn));
    const messages = createTokenBucket(limits.msgRate, limits.msgBurst, rateClock);
    const bytes = createTokenBucket(limits.byteRate, limits.byteBurst, rateClock);
    /** Messages received while the room loads; null once they are live. */
    let queue: { data: RawData; isBinary: boolean }[] | null =
      room.state === "loading" ? [] : null;
    /** Bytes in `queue`, also counted in queuedBytesTotal. */
    let queuedBytes = 0;
    let closed = false;

    /** Empties the queue and gives its bytes back to the process-wide budget. */
    function dropQueue(): void {
      queue = null;
      queuedBytesTotal -= queuedBytes;
      queuedBytes = 0;
    }

    function reject(code: number, reason: string, detail: string): void {
      closeLog(`ws-server: closing a connection in room ${room.id}: ${detail}`);
      dropQueue();
      rejectConn(conn, code, reason);
    }

    function receive(data: RawData, isBinary: boolean): void {
      try {
        if (!isBinary) throw new Error("Text frames are not supported");
        handleMessage(room, conn, toBytes(data), limits.maxAwarenessIds);
      } catch (err) {
        if (err instanceof RoomTooLargeError) {
          reject(CLOSE_ROOM_TOO_LARGE, "room too large", describeError(err));
          return;
        }
        reject(CLOSE_UNSUPPORTED, "unsupported message", describeError(err));
      }
    }

    conn.on("pong", () => alive.set(conn, true));

    conn.on("message", (data, isBinary) => {
      if (rejected.has(conn)) return;
      const size = byteLength(data);
      if (!messages.take(1) || !bytes.take(size)) {
        reject(CLOSE_RATE_LIMITED, "rate limited", "over the message or byte rate");
        return;
      }
      if (queue === null) {
        receive(data, isBinary);
        return;
      }
      if (queue.length >= MAX_QUEUED_MESSAGES) {
        reject(
          CLOSE_TRY_AGAIN,
          "try again later",
          `more than ${MAX_QUEUED_MESSAGES} messages while loading`,
        );
        return;
      }
      if (queuedBytes + size > limits.maxQueuedBytes) {
        reject(
          CLOSE_TRY_AGAIN,
          "try again later",
          `more than ${limits.maxQueuedBytes} bytes while loading`,
        );
        return;
      }
      if (queuedBytesTotal + size > limits.maxQueuedBytesTotal) {
        reject(
          CLOSE_TRY_AGAIN,
          "try again later",
          "the server's pre-load queue budget is full",
        );
        return;
      }
      queue.push({ data, isBinary });
      queuedBytes += size;
      queuedBytesTotal += size;
    });

    conn.on("close", () => {
      closed = true;
      dropQueue();
      const left = (connsPerIp.get(ip) ?? 1) - 1;
      if (left > 0) connsPerIp.set(ip, left);
      else connsPerIp.delete(ip);
      const inRoom = (held.get(room.id) ?? 1) - 1;
      if (inRoom > 0) held.set(room.id, inRoom);
      else held.delete(room.id);
      if (held.size === 0 && roomsPerIp.get(ip) === held) roomsPerIp.delete(ip);
      const controlled = room.conns.get(conn);
      room.conns.delete(conn);
      if (controlled && controlled.size > 0) {
        removeAwarenessStates(room.awareness, [...controlled], null);
      }
      // A no-op for a room that was already discarded. During shutdown,
      // flushAll saves the room instead, so it is counted there.
      if (!closing) rooms.release(room);
    });

    if (queue === null) {
      sendInitialState(conn, room);
      return;
    }
    void room.whenSettled().then((outcome) => {
      if (closed || rejected.has(conn)) return;
      if (outcome === "failed") {
        dropQueue();
        rejectConn(conn, CLOSE_TRY_AGAIN, "try again later");
        return;
      }
      const pending = queue ?? [];
      dropQueue();
      sendInitialState(conn, room);
      for (const { data, isBinary } of pending) {
        if (rejected.has(conn)) break;
        receive(data, isBinary);
      }
    });
  }

  /** Sync step 1 plus a snapshot of everyone's awareness state. */
  function sendInitialState(conn: WebSocket, room: Room): void {
    send(conn, encodeSyncStep1(room.doc));
    const states = room.awareness.getStates();
    if (states.size > 0) {
      send(conn, encodeAwareness(room.awareness, [...states.keys()]));
    }
  }

  server.maxConnections = limits.maxConnections;

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, () => {
        server.off("error", reject);
        resolve();
      });
    });
  } catch (err) {
    wss.close();
    rooms.destroy();
    await closeStore();
    throw err;
  }

  const heartbeat = setInterval(() => {
    // Forgets IPs whose room creations have all left the window.
    const now = Date.now();
    for (const ip of [...newRoomTimes.keys()]) recentNewRooms(ip, now);
    for (const conn of wss.clients) {
      if (overBacklog(conn)) continue;
      if (!alive.get(conn)) {
        conn.terminate();
        continue;
      }
      alive.set(conn, false);
      try {
        conn.ping();
      } catch {
        conn.terminate();
      }
    }
  }, heartbeatMs);

  function closeConn(conn: WebSocket): Promise<void> {
    if (conn.readyState === WebSocket.CLOSED) return Promise.resolve();
    return new Promise((resolve) => {
      const force = setTimeout(
        () => conn.terminate(),
        fast ? 0 : CLOSE_GRACE_MS,
      );
      conn.once("close", () => {
        clearTimeout(force);
        resolve();
      });
      send(conn, encodeRefusal(CLOSE_GOING_AWAY, "server shutting down"));
      conn.close(CLOSE_GOING_AWAY, "server shutting down");
    });
  }

  async function shutdown(): Promise<void> {
    clearInterval(heartbeat);
    // From here on flushAll is the only writer: no debounce or retry fires.
    rooms.haltSaves();
    // Stop accepting TCP connections first; the callback fires once every
    // remaining connection has ended.
    const httpClosed = new Promise<void>((resolve) =>
      server.close(() => resolve()),
    );
    // Re-read the live set until it is empty, in case an upgrade that was
    // already in flight completed after the first pass.
    while (wss.clients.size > 0) {
      await Promise.all([...wss.clients].map(closeConn));
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    server.closeAllConnections();
    await httpClosed;
    const { flushed, missed } = await rooms.flushAll(shutdownFlushMs);
    // A save still in flight gets its own budget past the flush deadline,
    // so store.close() normally never races it; past that it is abandoned.
    // Worst case: 1 s close grace + 10 s flush + 2 s settle = 13 s.
    const { abandoned } = await rooms.settleSaves(shutdownSettleMs);
    log(
      `ws-server: shutdown flushed ${flushed}, missed ${missed}, abandoned ${abandoned}`,
    );
    rooms.destroy();
    await closeStore();
  }

  async function closeStore(): Promise<void> {
    try {
      await store?.close();
    } catch (err) {
      log(`ws-server: closing the store failed: ${describeError(err)}`);
    }
  }

  return {
    port: (server.address() as AddressInfo).port,
    rooms,
    httpServer: server,
    close(options = {}) {
      if (options.fast && !fast) {
        fast = true;
        for (const conn of wss.clients) conn.terminate();
      }
      closing ??= shutdown();
      return closing;
    },
  };
}
