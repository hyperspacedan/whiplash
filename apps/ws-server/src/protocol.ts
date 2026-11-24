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

/** Sends if the socket is open; a failed send terminates the connection. */
export function send(conn: WebSocket, message: Uint8Array): void {
  if (conn.readyState !== WebSocket.OPEN) return;
  conn.send(message, (err) => {
    if (err) conn.terminate();
  });
}

function rethrow(error: Error): never {
  throw error;
}

/**
 * Applies one client message to the room. Throws on anything malformed or
 * unknown; the caller closes that connection.
 */
export function handleMessage(
  room: Room,
  conn: WebSocket,
  data: Uint8Array,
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
    case messageAwareness:
      // `conn` as origin lets the room record the client ids it controls.
      applyAwarenessUpdate(
        room.awareness,
        decoding.readVarUint8Array(decoder),
        conn,
      );
      return;
    default:
      throw new Error(`Unknown message type ${type}`);
  }
}
