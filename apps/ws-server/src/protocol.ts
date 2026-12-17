import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { WebSocket } from "ws";
import {
  type Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from "y-protocols/awareness";
import { readSyncMessage, writeSyncStep1, writeUpdate } from "y-protocols/sync";
import type * as Y from "yjs";
import type { Room } from "./rooms.js";

const syncStep2 = 1;
const syncUpdate = 2;

/** Wire message types, as used by y-websocket. */
export const messageSync = 0;
export const messageAwareness = 1;

/**
 * Sent just before the server closes a connection: the close code and reason
 * as a data message. Some proxies (Render's, in front of the deployed server)
 * pass data frames but drop the server's close frame, so the client would
 * otherwise only see an abnormal close (1006) about 20 s later. Not a
 * y-websocket type: clients without a handler log and ignore it.
 */
export const messageRefusal = 100;

export function encodeRefusal(code: number, reason: string): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, messageRefusal);
  encoding.writeVarUint(encoder, code);
  encoding.writeVarString(encoder, reason);
  return encoding.toUint8Array(encoder);
}

export const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** `'/abc'` → `'abc'`; anything that is not exactly one valid segment → `null`. */
export function parseRoomFromPath(pathname: string): string | null {
  if (!pathname.startsWith("/")) return null;
  const id = pathname.slice(1);
  return ROOM_ID.test(id) ? id : null;
}

export function encodeSyncStep1(doc: Y.Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, messageSync);
  writeSyncStep1(encoder, doc);
  return encoding.toUint8Array(encoder);
}

export function encodeDocUpdate(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, messageSync);
  writeUpdate(encoder, update);
  return encoding.toUint8Array(encoder);
}

export function encodeAwareness(
  awareness: Awareness,
  clients: number[],
): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, messageAwareness);
  encoding.writeVarUint8Array(
    encoder,
    encodeAwarenessUpdate(awareness, clients),
  );
  return encoding.toUint8Array(encoder);
}

/** Checks registered with onSend, run after each message sent to a connection. */
const sendChecks = new WeakMap<WebSocket, () => void>();

/** Runs `check` after every message send() writes to `conn`. */
export function onSend(conn: WebSocket, check: () => void): void {
  sendChecks.set(conn, check);
}

/** Sends if the socket is open; a failed send terminates the connection. */
export function send(conn: WebSocket, message: Uint8Array): void {
  if (conn.readyState !== WebSocket.OPEN) return;
  conn.send(message, (err) => {
    if (err) conn.terminate();
  });
  sendChecks.get(conn)?.();
}

function rethrow(error: Error): never {
  throw error;
}

/**
 * Throws if applying `update` would leave `conn` controlling more than `max`
 * client ids. Mirrors how the room records them: an id counts once a
 * non-null state for it would apply (a newer clock, whether the id is new,
 * re-added after removal, or updated), and stops counting once removed.
 * Echoes of other clients' states carry an equal or older clock, so they
 * never apply and are not counted.
 */
function checkAwarenessIds(
  room: Room,
  conn: WebSocket,
  update: Uint8Array,
  max: number,
): void {
  const controlled = new Set(room.conns.get(conn));
  const clocks = new Map<number, number>();
  const decoder = decoding.createDecoder(update);
  const count = decoding.readVarUint(decoder);
  for (let i = 0; i < count; i++) {
    const id = decoding.readVarUint(decoder);
    const clock = decoding.readVarUint(decoder);
    const state: unknown = JSON.parse(decoding.readVarString(decoder));
    const current = clocks.get(id) ?? room.awareness.meta.get(id)?.clock ?? 0;
    if (state === null) {
      if (current <= clock) controlled.delete(id);
    } else if (current < clock) {
      controlled.add(id);
    }
    clocks.set(id, Math.max(current, clock));
  }
  if (controlled.size > max) {
    throw new Error(`More than ${max} awareness client ids`);
  }
}

/**
 * Applies one client message to the room. Throws on anything malformed or
 * unknown, or on an awareness update that would leave the connection
 * controlling more than `maxAwarenessIds` client ids; the caller closes that
 * connection.
 */
export function handleMessage(
  room: Room,
  conn: WebSocket,
  data: Uint8Array,
  maxAwarenessIds = Infinity,
): void {
  const decoder = decoding.createDecoder(data);
  const type = decoding.readVarUint(decoder);
  switch (type) {
    case messageSync: {
      // Peek at the payload so an oversized update is refused before applying.
      const peek = decoding.createDecoder(data);
      decoding.readVarUint(peek);
      const syncType = decoding.readVarUint(peek);
      if (syncType === syncStep2 || syncType === syncUpdate) {
        room.admitUpdate(decoding.readVarUint8Array(peek));
      }
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, messageSync);
      // `conn` is the transaction origin. A bad update is rethrown instead
      // of y-protocols' default console.error.
      readSyncMessage(decoder, encoder, room.doc, conn, rethrow);
      if (encoding.length(encoder) > 1) {
        send(conn, encoding.toUint8Array(encoder));
      }
      return;
    }
    case messageAwareness: {
      const update = decoding.readVarUint8Array(decoder);
      checkAwarenessIds(room, conn, update, maxAwarenessIds);
      // `conn` as origin lets the room record the client ids it controls.
      applyAwarenessUpdate(room.awareness, update, conn);
      return;
    }
    default:
      throw new Error(`Unknown message type ${type}`);
  }
}
