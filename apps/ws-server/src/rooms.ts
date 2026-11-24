import type { WebSocket } from "ws";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import type { BoardStore } from "./persistence/store.js";
import { encodeAwareness, encodeDocUpdate, send } from "./protocol.js";

/** How long a room with no connections is kept before it is dropped. */
export const ROOM_IDLE_MS = 10 * 60 * 1000;
/** A load that has not settled by then counts as a failure. */
export const LOAD_TIMEOUT_MS = 5000;
/** Longest error reason written to the log. */
const MAX_REASON_LENGTH = 200;

/** Transaction origin of a snapshot applied from the store. */
export const PERSISTENCE_ORIGIN: unique symbol = Symbol("persistence");

/** `"unpersisted"`: there is no store, or the stored row was corrupt. */
export type RoomState = "loading" | "ready" | "unpersisted";
export type LoadOutcome = "ready" | "unpersisted" | "failed";

export interface RoomOptions {
  store?: BoardStore | null;
  loadTimeoutMs?: number;
  log?: (line: string) => void;
}

function describeError(err: unknown): string {
  const reason = err instanceof Error ? err.message : "unknown error";
  return reason.slice(0, MAX_REASON_LENGTH);
}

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
  state: RoomState;

  private readonly store: BoardStore | null;
  private readonly log: (line: string) => void;
  private readonly settled: Promise<LoadOutcome>;
  /** Bumped whenever a pending load stops counting, so its late result is ignored. */
  private loadGeneration = 0;
  private resolveSettled: ((outcome: LoadOutcome) => void) | null = null;
  private loadTimer: NodeJS.Timeout | undefined;

  constructor(
    id: string,
    {
      store = null,
      loadTimeoutMs = LOAD_TIMEOUT_MS,
      log = (line) => console.warn(line),
    }: RoomOptions = {},
  ) {
    this.id = id;
    this.doc = new Y.Doc();
    this.awareness = new Awareness(this.doc);
    // The server is not a participant, so it publishes no state of its own.
    this.awareness.setLocalState(null);
    this.conns = new Map();
    this.store = store;
    this.log = log;

    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      // The snapshot lands before any connection has synced; each one gets
      // it in the sync exchange instead.
      if (origin === PERSISTENCE_ORIGIN) return;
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

    if (store) {
      this.state = "loading";
      this.settled = this.load(store, loadTimeoutMs);
    } else {
      this.state = "unpersisted";
      this.settled = Promise.resolve("unpersisted");
    }
  }

  /** Whether the room's snapshot loaded and it has a store to save to. */
  get persisted(): boolean {
    return this.state === "ready" && this.store !== null;
  }

  /** Resolves once the load settles; at once for a room without a store. */
  whenSettled(): Promise<LoadOutcome> {
    return this.settled;
  }

  broadcast(message: Uint8Array): void {
    for (const conn of this.conns.keys()) send(conn, message);
  }

  destroy(): void {
    this.settle("failed");
    this.awareness.destroy();
    this.doc.destroy();
  }

  private load(store: BoardStore, timeoutMs: number): Promise<LoadOutcome> {
    const generation = ++this.loadGeneration;
    const settled = new Promise<LoadOutcome>((resolve) => {
      this.resolveSettled = resolve;
    });
    this.loadTimer = setTimeout(() => {
      this.log(
        `ws-server: load timed out for room ${this.id} after ${timeoutMs} ms`,
      );
      this.settle("failed");
    }, timeoutMs);
    void this.readRow(store).then((result) => {
      if (generation !== this.loadGeneration) return;
      if (result.ok) {
        this.settle(this.applySnapshot(result.row));
        return;
      }
      this.log(
        `ws-server: load failed for room ${this.id}: ${describeError(result.err)}`,
      );
      this.settle("failed");
    });
    return settled;
  }

  /** Never rejects, even for a store that throws synchronously. */
  private async readRow(
    store: BoardStore,
  ): Promise<{ ok: true; row: Uint8Array | null } | { ok: false; err: unknown }> {
    try {
      return { ok: true, row: await store.load(this.id) };
    } catch (err) {
      return { ok: false, err };
    }
  }

  private applySnapshot(row: Uint8Array | null): LoadOutcome {
    if (row === null) return "ready";
    try {
      // Validate on a scratch doc first, so a row that throws partway
      // through leaves the room's doc empty.
      const scratch = new Y.Doc();
      try {
        Y.applyUpdate(scratch, row);
      } finally {
        scratch.destroy();
      }
    } catch (err) {
      this.log(
        `ws-server: CORRUPT ROW for room ${this.id}; running unpersisted, row left untouched: ${describeError(err)}`,
      );
      return "unpersisted";
    }
    try {
      Y.applyUpdate(this.doc, row, PERSISTENCE_ORIGIN);
    } catch (err) {
      // Not expected once the scratch doc accepted the row; guarded so a
      // throw settles the load instead of leaving it to the timeout.
      this.log(
        `ws-server: snapshot failed to apply for room ${this.id}; running unpersisted, row left untouched: ${describeError(err)}`,
      );
      return "unpersisted";
    }
    return "ready";
  }

  /** Settles a pending load once; any later result for it is ignored. */
  private settle(outcome: LoadOutcome): void {
    const resolve = this.resolveSettled;
    if (!resolve) return;
    this.resolveSettled = null;
    this.loadGeneration++;
    clearTimeout(this.loadTimer);
    // A failed room is discarded and never saved.
    this.state = outcome === "ready" ? "ready" : "unpersisted";
    resolve(outcome);
  }
}

export class RoomRegistry {
  private readonly rooms = new Map<string, Room>();
  private readonly dropTimers = new Map<Room, NodeJS.Timeout>();
  private readonly idleMs: number;
  private readonly roomOptions: RoomOptions;

  constructor({
    idleMs = ROOM_IDLE_MS,
    store = null,
    loadTimeoutMs = LOAD_TIMEOUT_MS,
    log = (line) => console.warn(line),
  }: { idleMs?: number } & RoomOptions = {}) {
    this.idleMs = idleMs;
    this.roomOptions = { store, loadTimeoutMs, log };
  }

  get size(): number {
    return this.rooms.size;
  }

  /** Returns the room, creating it if needed and cancelling a pending drop. */
  get(id: string): Room {
    let room = this.rooms.get(id);
    if (!room) {
      const created = new Room(id, this.roomOptions);
      this.rooms.set(id, created);
      // A room whose load failed is dropped, so the next connection starts
      // a fresh load. Registered before any connection's own handler.
      void created.whenSettled().then((outcome) => {
        if (outcome === "failed") this.discard(created);
      });
      room = created;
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

  /** Removes the room from the registry and destroys it; a no-op once it is gone. */
  discard(room: Room): void {
    if (this.rooms.get(room.id) !== room) return;
    this.cancelDrop(room);
    this.rooms.delete(room.id);
    room.destroy();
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
