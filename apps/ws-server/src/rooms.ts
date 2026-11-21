import type { WebSocket } from "ws";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { encodeAwareness, encodeDocUpdate, send } from "./protocol.js";

/** How long a room with no connections is kept before it is dropped. */
export const ROOM_IDLE_MS = 10 * 60 * 1000;

interface AwarenessChange {
  added: number[];
  updated: number[];
  removed: number[];
}

export class Room {
  readonly id: string;
  readonly doc: Y.Doc;
  readonly awareness: Awareness;
  /** Each connection, mapped to the awareness client ids it controls. */
  readonly conns: Map<WebSocket, Set<number>>;

  constructor(id: string) {
    this.id = id;
    this.doc = new Y.Doc();
    this.awareness = new Awareness(this.doc);
    // The server is not a participant, so it publishes no state of its own.
    this.awareness.setLocalState(null);
    this.conns = new Map();

    this.doc.on("update", (update: Uint8Array) => {
      this.broadcast(encodeDocUpdate(update));
    });

    this.awareness.on(
      "update",
      ({ added, updated, removed }: AwarenessChange, origin: unknown) => {
        const controlled = this.conns.get(origin as WebSocket);
        if (controlled) {
          for (const id of added) controlled.add(id);
          for (const id of removed) controlled.delete(id);
        }
        this.broadcast(
          encodeAwareness(this.awareness, [...added, ...updated, ...removed]),
        );
      },
    );
  }

  broadcast(message: Uint8Array): void {
    for (const conn of this.conns.keys()) send(conn, message);
  }

  destroy(): void {
    this.awareness.destroy();
    this.doc.destroy();
  }
}

export class RoomRegistry {
  private readonly rooms = new Map<string, Room>();
  private readonly dropTimers = new Map<Room, NodeJS.Timeout>();
  private readonly idleMs: number;

  constructor(idleMs: number = ROOM_IDLE_MS) {
    this.idleMs = idleMs;
  }

  get size(): number {
    return this.rooms.size;
  }

  /** Returns the room, creating it if needed and cancelling a pending drop. */
  get(id: string): Room {
    let room = this.rooms.get(id);
    if (!room) {
      room = new Room(id);
      this.rooms.set(id, room);
    }
    this.cancelDrop(room);
    return room;
  }

  /** Schedules the room's drop once it has no connections left. */
  release(room: Room): void {
    if (room.conns.size > 0 || this.rooms.get(room.id) !== room) return;
    this.cancelDrop(room);
    this.dropTimers.set(
      room,
      setTimeout(() => {
        this.dropTimers.delete(room);
        if (room.conns.size > 0) return;
        this.rooms.delete(room.id);
        room.destroy();
      }, this.idleMs),
    );
  }

  /** Cancels every pending drop and destroys every room. */
  destroy(): void {
    for (const timer of this.dropTimers.values()) clearTimeout(timer);
    this.dropTimers.clear();
    for (const room of this.rooms.values()) room.destroy();
    this.rooms.clear();
  }

  private cancelDrop(room: Room): void {
    const timer = this.dropTimers.get(room);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.dropTimers.delete(room);
  }
}
