import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RoomSaver,
  SAVE_DEBOUNCE_MS,
  SAVE_MAX_WAIT_MS,
  SAVE_RETRY_MAX_MS,
  SAVE_RETRY_MIN_MS,
  SHUTDOWN_FLUSH_MS,
  SHUTDOWN_SETTLE_MS,
} from "./saver.js";

/** A save whose calls each wait until the test resolves or rejects them. */
function controlledSave() {
  const calls: { resolve: () => void; reject: (err: Error) => void }[] = [];
  const save = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        calls.push({ resolve, reject });
      }),
  );
  return { save, calls };
}

const savers: RoomSaver[] = [];
function makeSaver(save: () => Promise<void>, log: (l: string) => void = () => {}) {
  const saver = new RoomSaver({
    save,
    debounceMs: SAVE_DEBOUNCE_MS,
    maxWaitMs: SAVE_MAX_WAIT_MS,
    log,
  });
  savers.push(saver);
  return saver;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  for (const s of savers.splice(0)) s.dispose();
  vi.useRealTimers();
});

describe("saver constants", () => {
  it("match the global constraints", () => {
    expect(SAVE_DEBOUNCE_MS).toBe(10_000);
    expect(SAVE_MAX_WAIT_MS).toBe(30_000);
    expect(SAVE_RETRY_MIN_MS).toBe(2_000);
    expect(SAVE_RETRY_MAX_MS).toBe(60_000);
    expect(SHUTDOWN_FLUSH_MS).toBe(10_000);
    expect(SHUTDOWN_SETTLE_MS).toBe(2_000);
  });
});

describe("RoomSaver", () => {
  it("saves exactly 10 s after one change, not before", async () => {
    const save = vi.fn(async () => {});
    const saver = makeSaver(save);
    saver.markDirty();
    expect(saver.dirty).toBe(true);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(saver.dirty).toBe(false);
  });

  it("saves at the 30 s max wait under a change every 5 s", async () => {
    const save = vi.fn(async () => {});
    const saver = makeSaver(save);
    saver.markDirty();
    for (let t = 5_000; t < 30_000; t += 5_000) {
      await vi.advanceTimersByTimeAsync(5_000);
      expect(save).not.toHaveBeenCalled();
      saver.markDirty();
    }
    // t = 25 000: the next 10 s debounce would land at 35 000.
    await vi.advanceTimersByTimeAsync(4_999);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("never overlaps saves; a change during a save schedules a follow-up", async () => {
    const { save, calls } = controlledSave();
    const saver = makeSaver(save);
    saver.markDirty();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(save).toHaveBeenCalledTimes(1);

    saver.markDirty();
    await vi.advanceTimersByTimeAsync(SAVE_MAX_WAIT_MS * 2);
    expect(save).toHaveBeenCalledTimes(1);
    expect(saver.dirty).toBe(true);

    // The change is old by now, so its max wait has passed: the follow-up is due at once.
    calls[0].resolve();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(2);
    calls[1].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(saver.dirty).toBe(false);
  });

  it("debounces a change made during a quick save from its own time", async () => {
    const { save, calls } = controlledSave();
    const saver = makeSaver(save);
    saver.markDirty();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    saver.markDirty();
    await vi.advanceTimersByTimeAsync(100);
    calls[0].resolve();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS - 101);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("retries a failed save with backoff doubling from 2 s to a 60 s cap", async () => {
    const lines: string[] = [];
    const save = vi.fn(async () => {
      throw new Error("db down");
    });
    const saver = makeSaver(save, (l) => lines.push(l));
    saver.markDirty();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(save).toHaveBeenCalledTimes(1);
    expect(lines.at(-1)).toContain("db down");

    const expected = [2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000];
    for (const gap of expected) {
      const before = save.mock.calls.length;
      await vi.advanceTimersByTimeAsync(gap - 1);
      expect(save).toHaveBeenCalledTimes(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(save).toHaveBeenCalledTimes(before + 1);
    }
    expect(saver.dirty).toBe(true);
  });

  it("an edit during backoff does not make the retry fire early", async () => {
    let fail = true;
    const save = vi.fn(async () => {
      if (fail) throw new Error("db down");
    });
    const saver = makeSaver(save);
    saver.markDirty();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MIN_MS); // retry 1 fails; next in 4 s
    expect(save).toHaveBeenCalledTimes(2);

    fail = false;
    saver.markDirty();
    await vi.advanceTimersByTimeAsync(3_999);
    expect(save).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(3);
    expect(saver.dirty).toBe(false);
  });

  it("resets the backoff after a successful save", async () => {
    let fail = true;
    const save = vi.fn(async () => {
      if (fail) throw new Error("db down");
    });
    const saver = makeSaver(save);
    saver.markDirty();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS); // fails
    await vi.advanceTimersByTimeAsync(2_000); // fails
    fail = false;
    await vi.advanceTimersByTimeAsync(4_000); // succeeds
    expect(save).toHaveBeenCalledTimes(3);
    expect(saver.dirty).toBe(false);

    fail = true;
    saver.markDirty();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    expect(save).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(save).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(5);
  });

  it("flush() during a pending debounce saves at once and resolves true", async () => {
    const save = vi.fn(async () => {});
    const saver = makeSaver(save);
    saver.markDirty();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(saver.flush()).resolves.toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    // The debounce was cancelled.
    await vi.advanceTimersByTimeAsync(SAVE_MAX_WAIT_MS);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("flush() on a clean saver resolves true without saving", async () => {
    const save = vi.fn(async () => {});
    const saver = makeSaver(save);
    await expect(saver.flush()).resolves.toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("flush() during a save awaits it, then saves the remainder once", async () => {
    const { save, calls } = controlledSave();
    const saver = makeSaver(save);
    saver.markDirty();
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS);
    saver.markDirty();

    let result: boolean | undefined;
    const flushing = saver.flush().then((r) => (result = r));
    const second = saver.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);

    calls[0].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(result).toBeUndefined();

    calls[1].resolve();
    await flushing;
    expect(result).toBe(true);
    await expect(second).resolves.toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
    expect(saver.dirty).toBe(false);
  });

  it("flush() resolves false when the save fails, and keeps retrying", async () => {
    let fail = true;
    const save = vi.fn(async () => {
      if (fail) throw new Error("db down");
    });
    const saver = makeSaver(save);
    saver.markDirty();
    await expect(saver.flush()).resolves.toBe(false);
    expect(saver.dirty).toBe(true);
    fail = false;
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MIN_MS);
    expect(save).toHaveBeenCalledTimes(2);
    expect(saver.dirty).toBe(false);
  });

  it("dispose() cancels every timer", async () => {
    const save = vi.fn(async () => {
      throw new Error("db down");
    });
    const debounced = makeSaver(save);
    debounced.markDirty();
    const retrying = makeSaver(save);
    retrying.markDirty();
    await retrying.flush(); // fails; a retry is scheduled
    expect(save).toHaveBeenCalledTimes(1);

    debounced.dispose();
    retrying.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MAX_MS * 2);
    expect(save).toHaveBeenCalledTimes(1);
    debounced.markDirty();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("flush({ respectBackoff: true }) waits for a pending retry instead of saving", async () => {
    const save = vi.fn(async () => {
      throw new Error("db down");
    });
    const saver = makeSaver(save);
    saver.markDirty();
    await expect(saver.flush()).resolves.toBe(false); // retry due in 2 s
    expect(save).toHaveBeenCalledTimes(1);

    let result: boolean | undefined;
    void saver.flush({ respectBackoff: true }).then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MIN_MS - 1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    // The retry's own save; the flush resolves with its outcome.
    expect(save).toHaveBeenCalledTimes(2);
    expect(result).toBe(false);
  });

  it("flush({ respectBackoff: true }) resolves true when the retry succeeds", async () => {
    let fail = true;
    const save = vi.fn(async () => {
      if (fail) throw new Error("db down");
    });
    const saver = makeSaver(save);
    saver.markDirty();
    await saver.flush();
    fail = false;
    const flushing = saver.flush({ respectBackoff: true });
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MIN_MS);
    await expect(flushing).resolves.toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("flush() without respectBackoff still saves at once during backoff", async () => {
    const save = vi.fn(async () => {
      throw new Error("db down");
    });
    const saver = makeSaver(save);
    saver.markDirty();
    await saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
    await saver.flush();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("after halt(), a failed save schedules no retry and markDirty() no debounce", async () => {
    const save = vi.fn(async () => {
      throw new Error("db down");
    });
    const saver = makeSaver(save);
    saver.markDirty();
    saver.halt();
    expect(vi.getTimerCount()).toBe(0);
    saver.markDirty();
    expect(vi.getTimerCount()).toBe(0);
    // flush() still saves.
    await expect(saver.flush()).resolves.toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(SAVE_RETRY_MAX_MS * 2);
    expect(save).toHaveBeenCalledTimes(1);
    expect(saver.dirty).toBe(true);
  });

  it("halt() releases a flush waiting on the retry it cancels", async () => {
    const save = vi.fn(async () => {
      throw new Error("db down");
    });
    const saver = makeSaver(save);
    saver.markDirty();
    await saver.flush();
    const flushing = saver.flush({ respectBackoff: true });
    saver.halt();
    await expect(flushing).resolves.toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("settled() resolves once no save is in flight", async () => {
    const { save, calls } = controlledSave();
    const saver = makeSaver(save);
    await saver.settled(); // nothing in flight
    saver.markDirty();
    void saver.flush();
    let done = false;
    void saver.settled().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    calls[0].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });
});
