/** A save fires this long after the last change... */
export const SAVE_DEBOUNCE_MS = 10_000;
/** ...and at most this long after the first unsaved change. */
export const SAVE_MAX_WAIT_MS = 30_000;
/** A failed save is retried after this long, doubling each time... */
export const SAVE_RETRY_MIN_MS = 2_000;
/** ...up to this cap. */
export const SAVE_RETRY_MAX_MS = 60_000;
/** How long shutdown waits for dirty rooms to save. */
export const SHUTDOWN_FLUSH_MS = 10_000;
/**
 * How long shutdown then waits for saves still in flight before abandoning
 * them. Worst case: 1 s close grace + 10 s flush + 2 s settle = 13 s.
 */
export const SHUTDOWN_SETTLE_MS = 2_000;

/** Longest error reason written to the log. */
const MAX_REASON_LENGTH = 200;

export interface RoomSaverOptions {
  /** Writes the current state; a rejection is retried with backoff. */
  save: () => Promise<void>;
  debounceMs: number;
  maxWaitMs: number;
  log: (line: string) => void;
}

/**
 * Schedules one room's saves: debounced, never overlapping, and retried
 * with exponential backoff when they fail.
 */
export class RoomSaver {
  private readonly save: () => Promise<void>;
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly log: (line: string) => void;

  /** Whether there are changes no save has started on yet. */
  private changed = false;
  private firstChangeAt = 0;
  private lastChangeAt = 0;
  private inFlight: Promise<void> | null = null;
  private debounceTimer: NodeJS.Timeout | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private failures = 0;
  private disposed = false;
  /** Set by halt(): no timer starts a save from then on. */
  private halted = false;
  /** Resolves flushes waiting on the pending retry, once it fires or is cleared. */
  private releaseRetryWaiters: (() => void) | undefined;
  private retryFired: Promise<void> | undefined;

  constructor({ save, debounceMs, maxWaitMs, log }: RoomSaverOptions) {
    this.save = save;
    this.debounceMs = debounceMs;
    this.maxWaitMs = maxWaitMs;
    this.log = log;
  }

  /** Whether anything is unsaved, including a save still in flight. */
  get dirty(): boolean {
    return this.changed || this.inFlight !== null;
  }

  markDirty(): void {
    if (this.disposed) return;
    const now = Date.now();
    if (!this.changed) this.firstChangeAt = now;
    this.changed = true;
    this.lastChangeAt = now;
    // An in-flight save reschedules when it settles, and a pending retry
    // is not shortened by a new change.
    if (this.inFlight === null && this.retryTimer === undefined) {
      this.scheduleDebounce();
    }
  }

  /**
   * Resolves true when nothing is left unsaved; awaits an in-flight save
   * first. With `respectBackoff`, a pending retry is waited for and its
   * save awaited, instead of a save starting early.
   */
  async flush({ respectBackoff = false }: { respectBackoff?: boolean } = {}): Promise<boolean> {
    if (respectBackoff && this.retryFired) {
      await this.retryFired;
      // The retry's save, or one a concurrent flush started meanwhile.
      if (this.inFlight) await this.inFlight;
      return !this.dirty;
    }
    if (this.inFlight) await this.inFlight;
    if (this.changed && this.inFlight === null && !this.disposed) this.start();
    // Either the save just started, or one a concurrent flush started.
    if (this.inFlight) await this.inFlight;
    return !this.dirty;
  }

  /** Resolves once no save is in flight. */
  async settled(): Promise<void> {
    while (this.inFlight) await this.inFlight;
  }

  /** Whether a save is in flight. */
  get saving(): boolean {
    return this.inFlight !== null;
  }

  /** Stops every timer for good: from now on only flush() saves. */
  halt(): void {
    this.halted = true;
    this.clearTimers();
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
  }

  private scheduleDebounce(): void {
    if (this.halted) return;
    clearTimeout(this.debounceTimer);
    const due = Math.min(
      this.lastChangeAt + this.debounceMs,
      this.firstChangeAt + this.maxWaitMs,
    );
    this.debounceTimer = setTimeout(
      () => this.start(),
      Math.max(0, due - Date.now()),
    );
  }

  private start(): void {
    this.clearTimers();
    this.changed = false;
    let pending: Promise<void>;
    try {
      pending = this.save();
    } catch (err) {
      pending = Promise.reject(err);
    }
    this.inFlight = this.settle(pending);
  }

  /** Never rejects; always settles after `inFlight` is assigned. */
  private async settle(pending: Promise<void>): Promise<void> {
    let failed = false;
    try {
      await pending;
      this.failures = 0;
    } catch (err) {
      failed = true;
      // The failed state is the newest one too, so it is all still unsaved.
      if (!this.changed) this.firstChangeAt = Date.now();
      this.changed = true;
      this.failures++;
      if (!this.disposed) {
        const reason = err instanceof Error ? err.message : "unknown error";
        this.log(
          `save failed, retrying in ${this.retryDelay()} ms: ${reason.slice(0, MAX_REASON_LENGTH)}`,
        );
      }
    } finally {
      this.inFlight = null;
    }
    if (this.disposed || this.halted) return;
    if (failed) {
      this.retryTimer = setTimeout(() => this.start(), this.retryDelay());
      this.retryFired = new Promise((resolve) => {
        this.releaseRetryWaiters = resolve;
      });
    } else if (this.changed) {
      this.scheduleDebounce();
    }
  }

  private retryDelay(): number {
    return Math.min(
      SAVE_RETRY_MIN_MS * 2 ** (this.failures - 1),
      SAVE_RETRY_MAX_MS,
    );
  }

  private clearTimers(): void {
    clearTimeout(this.debounceTimer);
    clearTimeout(this.retryTimer);
    this.debounceTimer = undefined;
    this.retryTimer = undefined;
    // start() clears the timers before it assigns `inFlight`; waiters resume
    // later, as microtasks, and so see the save it started.
    this.releaseRetryWaiters?.();
    this.releaseRetryWaiters = undefined;
    this.retryFired = undefined;
  }
}
