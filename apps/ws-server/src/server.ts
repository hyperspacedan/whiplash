import http from "node:http";
import type { AddressInfo } from "node:net";
import { type RawData, WebSocket, WebSocketServer } from "ws";
import { removeAwarenessStates } from "y-protocols/awareness";
import {
  encodeAwareness,
  encodeSyncStep1,
  handleMessage,
  parseRoomFromPath,
  send,
} from "./protocol.js";
import { type Room, RoomRegistry } from "./rooms.js";

export const MAX_PAYLOAD = 5 * 1024 * 1024;
export const HEARTBEAT_MS = 30_000;
/** How long close() waits for a client's close handshake before terminating it. */
const CLOSE_GRACE_MS = 1000;

export const CLOSE_INVALID_ROOM = 4400;
export const CLOSE_UNSUPPORTED = 1003;
export const CLOSE_GOING_AWAY = 1001;

export interface WsServerOptions {
  /** `0` picks a free port. */
  port: number;
  roomIdleMs?: number;
  heartbeatMs?: number;
}

export interface WsServer {
  port: number;
  rooms: RoomRegistry;
  close(): Promise<void>;
}

function toBytes(data: RawData): Uint8Array {
  if (Array.isArray(data)) return Buffer.concat(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return data;
}

export async function createWsServer({
  port,
  roomIdleMs,
  heartbeatMs = HEARTBEAT_MS,
}: WsServerOptions): Promise<WsServer> {
  const rooms = new RoomRegistry(roomIdleMs);
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
  /** Whether each connection has answered the last heartbeat ping. */
  const alive = new WeakMap<WebSocket, boolean>();

  const server = http.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("ok");
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  });

  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    const roomId = parseRoomFromPath(pathname);
    wss.handleUpgrade(req, socket, head, (conn) => {
      if (roomId === null) {
        conn.close(CLOSE_INVALID_ROOM, "invalid room");
        return;
      }
      setupConnection(conn, rooms.get(roomId));
    });
  });

  function setupConnection(conn: WebSocket, room: Room): void {
    room.conns.set(conn, new Set());
    alive.set(conn, true);

    // ws emits 'error' for protocol violations (e.g. an oversized frame)
    // and then closes the socket itself; cleanup happens on 'close'.
    conn.on("error", () => {});
    conn.on("pong", () => alive.set(conn, true));

    conn.on("message", (data, isBinary) => {
      try {
        if (!isBinary) throw new Error("Text frames are not supported");
        handleMessage(room, conn, toBytes(data));
      } catch {
        conn.close(CLOSE_UNSUPPORTED, "unsupported message");
      }
    });

    conn.on("close", () => {
      const controlled = room.conns.get(conn);
      room.conns.delete(conn);
      if (controlled && controlled.size > 0) {
        removeAwarenessStates(room.awareness, [...controlled], null);
      }
      rooms.release(room);
    });

    send(conn, encodeSyncStep1(room.doc));
    const states = room.awareness.getStates();
    if (states.size > 0) {
      send(conn, encodeAwareness(room.awareness, [...states.keys()]));
    }
  }

  const heartbeat = setInterval(() => {
    for (const conn of wss.clients) {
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

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => {
      server.off("error", reject);
      resolve();
    });
  });

  function closeConn(conn: WebSocket): Promise<void> {
    if (conn.readyState === WebSocket.CLOSED) return Promise.resolve();
    return new Promise((resolve) => {
      const force = setTimeout(() => conn.terminate(), CLOSE_GRACE_MS);
      conn.once("close", () => {
        clearTimeout(force);
        resolve();
      });
      conn.close(CLOSE_GOING_AWAY, "server shutting down");
    });
  }

  let closing: Promise<void> | null = null;

  return {
    port: (server.address() as AddressInfo).port,
    rooms,
    close() {
      closing ??= (async () => {
        clearInterval(heartbeat);
        await Promise.all([...wss.clients].map(closeConn));
        await new Promise<void>((resolve) => wss.close(() => resolve()));
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        });
        rooms.destroy();
      })();
      return closing;
    },
  };
}
