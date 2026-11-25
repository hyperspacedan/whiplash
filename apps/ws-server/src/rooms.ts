import { setTimeout as delay } from "node:timers/promises";
import type { WebSocket } from "ws";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import {
  RoomSaver,
  SAVE_DEBOUNCE_MS,
  SAVE_MAX_WAIT_MS,
  SAVE_RETRY_MIN_MS,
} from "./persistence/saver.js";
import type { BoardStore } from "./persistence/store.js";
import { encodeAwareness, encodeDocUpdate, send } from "./protocol.js";

/** How long a room with no connections is kept before it is dropped. */
export const ROOM_IDLE_MS = 10 * 60 * 1000;
/** A load that has not settled by then counts as a failure. */
export const LOAD_TIMEOUT_MS = 5000;
/** Longest error reason written to the log. */
const MAX_REASON_LENGTH = 200;

/** Largest a room's encoded state may grow to. */
export const MAX_ROOM_BYTES = 4 * 1024 * 1024;

/** Thrown before applying an update that would take a room over its cap. */
export class RoomTooLargeError extends Error {
  constructor() {
    super("room too large");
    this.name = "RoomTooLargeError";
  }
}

/** Transaction origin of a snapshot applied from the store. */
export const PERSISTENCE_ORIGIN: unique symbol = Symbol("persistence");

/** `"unpersisted"`: there is no store, or the stored row was corrupt. */
export type RoomState = "loading" | "ready" | "unpersisted";
export type LoadOutcome = "ready" | "unpersisted" | "failed";

export interface RoomOptions {
  store?: BoardStore | null;
  loadTimeoutMs?: number;
  saveDebounceMs?: number;
  saveMaxWaitMs?: number;
  /** Cap on a room's encoded size; tests lower it. */
  maxRoomBytes?: number;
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
  /** Upper-bound guess of the doc's encoded size; made exact whenever it nears the cap. */
  private sizeEstimate: number;
  /** Bytes admitted since the current save encoded its state; exact measures leave it alone. */
  private admittedSinceSaveStart = 0;

  private readonly store: BoardStore | null;
  private readonly maxRoomBytes: number;
  private readonly log: (line: string) => void;
  private readonly saveDebounceMs: number;
  private readonly saveMaxWaitMs: number;
  /** Present only once the room is persisted. */
  private saver: RoomSaver | null = null;
  private readonly settled: Promise<LoadOutcome>;
  /** Bumped whenever a pending load stops counting, so its late result is ignored. */
  private loadGeneration = 0;
  private resolveSettled: ((outcome: LoadOutcome) => void) | null = null;
  private loadTimer: NodeJS.Timeout | undefined;
  /** Set by haltSaves(), so a saver created later starts halted too. */
  private savesHalted = false;

  constructor(
    id: string,
    {
      store = null,
      loadTimeoutMs = LOAD_TIMEOUT_MS,
      saveDebounceMs = SAVE_DEBOUNCE_MS,
      saveMaxWaitMs = SAVE_MAX_WAIT_MS,
      maxRoomBytes = MAX_ROOM_BYTES,
      log = (line) => console.warn(line),
    }: RoomOptions = {},
  ) {
    this.id = id;
    this.maxRoomBytes = maxRoomBytes;
    this.doc = new Y.Doc();
    this.sizeEstimate = Y.encodeStateAsUpdate(this.doc).length;
    this.awareness = new Awareness(this.doc);
    // The server is not a participant, so it publishes no state of its own.
    this.awareness.setLocalState(null);
    this.conns = new Map();
    this.store = store;
    this.log = log;
    this.saveDebounceMs = saveDebounceMs;
    this.saveMaxWaitMs = saveMaxWaitMs;

    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      // The snapshot lands before any connection has synced; each one gets
      // it in the sync exchange instead.
      if (origin === PERSISTENCE_ORIGIN) return;
      this.saver?.markDirty();
      this.broadcast(encodeDocUpdate(update));
    });

    this.awareness.on(
      "update",
      ({ added, updated, removed }: AwarenessChange, origin: unknown) => {
        const controlled = this.conns.get(origin as WebSocket);
        if (controlled) {
          // `updated` too: an id re-added after removal arrives as an update
          // (its meta is kept), and must still count and be cleaned up.
          // Echoes of other clients' states never apply, so never appear here.
          for (const id of [...added, ...updated]) controlled.add(id);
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

  /** Whether the room has changes not yet saved, including a save in flight. */
  get dirty(): boolean {
    return this.saver?.dirty ?? false;
  }

  /** Whether a save is in flight. */
  get saving(): boolean {
    return this.saver?.saving ?? false;
  }

  /**
   * Saves now if dirty (with `respectBackoff`, waits out a pending retry
   * instead); resolves true once nothing is left unsaved.
   */
  flush(opts?: { respectBackoff?: boolean }): Promise<boolean> {
    return this.saver?.flush(opts) ?? Promise.resolve(true);
  }

  /** From now on only flush() saves; no debounce or retry timer does. */
  haltSaves(): void {
    this.savesHalted = true;
    this.saver?.halt();
  }

  /** Resolves once no save is in flight. */
  savesSettled(): Promise<void> {
    return this.saver?.settled() ?? Promise.resolve();
  }

  /**
   * Called with an update before it is applied. Throws RoomTooLargeError if
   * applying it would take the room over its cap; otherwise counts it.
   */
  admitUpdate(update: Uint8Array): void {
    if (this.sizeEstimate + update.length > this.maxRoomBytes) {
      // The estimate only over-counts (overlapping updates), so measure.
      const exact = Y.mergeUpdates([Y.encodeStateAsUpdate(this.doc), update])
        .length;
      if (exact > this.maxRoomBytes) throw new RoomTooLargeError();
      this.sizeEstimate = exact;
    } else {
      this.sizeEstimate += update.length;
    }
    this.admittedSinceSaveStart += update.length;
  }

  broadcast(message: Uint8Array): void {
    for (const conn of this.conns.keys()) send(conn, message);
  }

  destroy(): void {
    this.settle("failed");
    this.saver?.dispose();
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
    this.sizeEstimate = row.length;
    return "ready";
  }

  /** The one place a room's state is written to the store. */
  private async saveSnapshot(store: BoardStore): Promise<void> {
    // RoomSaver never overlaps saves, so one counter suffices.
    this.admittedSinceSaveStart = 0;
    const state = Y.encodeStateAsUpdate(this.doc);
    await store.save(this.id, state);
    // Updates admitted while the save was in flight are not in `state`.
    this.sizeEstimate = state.length + this.admittedSinceSaveStart;
    this.log(`saved room ${this.id} (${state.length} bytes)`);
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
    const store = this.store;
    if (this.state === "ready" && store) {
      this.saver = new RoomSaver({
        save: () => this.saveSnapshot(store),
        debounceMs: this.saveDebounceMs,
        maxWaitMs: this.saveMaxWaitMs,
        log: (line) => this.log(`ws-server: room ${this.id}: ${line}`),
      });
      if (this.savesHalted) this.saver.halt();
    }
    resolve(outcome);
  }
}

export class RoomRegistry {
  /** Ordered least-recently-used first: a room is moved to the end on each use. */
  private readonly rooms = new Map<string, Room>();
  /**
   * Each room's pending drop. An entry stays while the drop awaits its
   * flush, so a rejoin (which removes it) cancels the drop.
   */
  private readonly drops = new Map<Room, { timer?: NodeJS.Timeout }>();
  private readonly idleMs: number;
  private readonly maxRooms: number;
  private readonly roomOptions: RoomOptions;
  /** Set by haltSaves(): shutdown's flushAll is the only writer left. */
  private halted = false;

  constructor({
    idleMs = ROOM_IDLE_MS,
    maxRooms = Infinity,
    store = null,
    loadTimeoutMs = LOAD_TIMEOUT_MS,
    saveDebounceMs = SAVE_DEBOUNCE_MS,
    saveMaxWaitMs = SAVE_MAX_WAIT_MS,
    maxRoomBytes = MAX_ROOM_BYTES,
    log = (line) => console.warn(line),
  }: { idleMs?: number; maxRooms?: number } & RoomOptions = {}) {
    this.idleMs = idleMs;
    this.maxRooms = maxRooms;
    this.roomOptions = {
      store,
      loadTimeoutMs,
      saveDebounceMs,
      saveMaxWaitMs,
      maxRoomBytes,
      log,
    };
  }

  get size(): number {
    return this.rooms.size;
  }

  has(id: string): boolean {
    return this.rooms.has(id);
  }

  /** Whether admit(id) would return a room; changes nothing. */
  canAdmit(id: string): boolean {
    if (this.rooms.has(id) || this.rooms.size < this.maxRooms) return true;
    for (const room of this.rooms.values()) {
      if (room.conns.size === 0 && !room.dirty) return true;
    }
    return false;
  }

  /**
   * The room for a new connection: an existing one, or a new one while under
   * maxRooms. At the cap, evicts the least-recently-used room that has no
   * connections and nothing unsaved; if the only idle rooms are dirty,
   * starts a save of the least-recently-used one and returns null.
   */
  admit(id: string): Room | null {
    if (!this.rooms.has(id) && this.rooms.size >= this.maxRooms) {
      let dirtyIdle: Room | null = null;
      let evictable: Room | null = null;
      for (const room of this.rooms.values()) {
        if (room.conns.size > 0) continue;
        if (!room.dirty) {
          evictable = room;
          break;
        }
        dirtyIdle ??= room;
      }
      if (evictable) {
        // A loading room has nothing to save; discard cancels its load.
        this.discard(evictable);
      } else {
        if (dirtyIdle) void dirtyIdle.flush({ respectBackoff: true });
        return null;
      }
    }
    const room = this.get(id);
    this.touch(room);
    return room;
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

  /** Flushes the room and schedules its drop once it has no connections left. */
  release(room: Room): void {
    if (this.halted || this.rooms.get(room.id) !== room) return;
    this.touch(room);
    if (room.conns.size > 0) return;
    this.cancelDrop(room);
    void room.flush({ respectBackoff: true });
    this.armDrop(room);
  }

  /** Removes the room from the registry and destroys it; a no-op once it is gone. */
  discard(room: Room): void {
    if (this.rooms.get(room.id) !== room) return;
    this.cancelDrop(room);
    this.rooms.delete(room.id);
    room.destroy();
  }

  /**
   * Saves every dirty room, retrying failures, until each is clean or the
   * deadline passes. Rooms that were clean already count in neither total.
   */
  async flushAll(
    deadlineMs: number,
  ): Promise<{ flushed: number; missed: number }> {
    const dirty = [...this.rooms.values()].filter((room) => room.dirty);
    if (dirty.length === 0) return { flushed: 0, missed: 0 };
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), deadlineMs);
    const expired = new Promise<false>((resolve) =>
      deadline.signal.addEventListener("abort", () => resolve(false), {
        once: true,
      }),
    );
    try {
      const results = await Promise.all(
        dirty.map((room) =>
          Promise.race([flushUntilClean(room, deadline.signal), expired]),
        ),
      );
      const flushed = results.filter(Boolean).length;
      return { flushed, missed: results.length - flushed };
    } finally {
      clearTimeout(timer);
      deadline.abort();
    }
  }

  /**
   * Stops every save but flushAll's: debounce and retry timers stop, and no
   * room is released or dropped from now on.
   */
  haltSaves(): void {
    this.halted = true;
    for (const { timer } of this.drops.values()) clearTimeout(timer);
    // A drop awaiting its flush sees its entry gone and stops there.
    this.drops.clear();
    for (const room of this.rooms.values()) room.haltSaves();
  }

  /**
   * Waits up to `ms` for every save in flight to settle; the rooms whose
   * save is still in flight then are abandoned (left to finish unawaited).
   */
  async settleSaves(ms: number): Promise<{ abandoned: number }> {
    const saving = [...this.rooms.values()].filter((room) => room.saving);
    if (saving.length === 0) return { abandoned: 0 };
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), ms);
    });
    try {
      const settled = await Promise.all(
        saving.map((room) =>
          Promise.race([room.savesSettled().then(() => true), expired]),
        ),
      );
      return { abandoned: settled.filter((ok) => !ok).length };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Cancels every pending drop and destroys every room. */
  destroy(): void {
    for (const { timer } of this.drops.values()) clearTimeout(timer);
    this.drops.clear();
    for (const room of this.rooms.values()) room.destroy();
    this.rooms.clear();
  }

  /** Marks the room most recently used. */
  private touch(room: Room): void {
    this.rooms.delete(room.id);
    this.rooms.set(room.id, room);
  }

  private armDrop(room: Room): void {
    const drop: { timer?: NodeJS.Timeout } = {};
    drop.timer = setTimeout(() => void this.drop(room, drop), this.idleMs);
    this.drops.set(room, drop);
  }

  /**
   * Removes an idle room once nothing in it is left unsaved. A room still
   * dirty after its flush (a failing store) is kept and checked again later;
   * a loading room has nothing to save and goes at once.
   */
  private async drop(room: Room, drop: { timer?: NodeJS.Timeout }): Promise<void> {
    drop.timer = undefined;
    if (room.conns.size > 0) {
      this.drops.delete(room);
      return;
    }
    const clean = await room.flush({ respectBackoff: true });
    // A rejoin, discard or destroy during the flush removed this drop.
    if (this.drops.get(room) !== drop) return;
    this.drops.delete(room);
    if (room.conns.size > 0 || this.rooms.get(room.id) !== room) return;
    if (!clean) {
      this.armDrop(room);
      return;
    }
    this.rooms.delete(room.id);
    room.destroy();
  }

  private cancelDrop(room: Room): void {
    const drop = this.drops.get(room);
    if (drop === undefined) return;
    clearTimeout(drop.timer);
    this.drops.delete(room);
  }
}

/** Flushes until the room is clean, pausing between failed attempts; false once aborted. */
async function flushUntilClean(room: Room, signal: AbortSignal): Promise<boolean> {
  while (!signal.aborted) {
    if (await room.flush()) return true;
    try {
      await delay(SAVE_RETRY_MIN_MS, undefined, { signal });
    } catch {
      return false;
    }
  }
  return false;
}
