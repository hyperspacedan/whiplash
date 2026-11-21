import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createThrottle } from "./throttle";

describe("createThrottle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => vi.useRealTimers());

  const make = () => {
    const calls: Array<[number, string]> = [];
    const t = createThrottle<string>((v) => calls.push([Date.now(), v]), 33, () => Date.now());
    return { calls, t };
  };

  it("pushes at 0, 10, 20, 40: fires v0 at 0, the latest at 33, then the trailing one", () => {
    const { calls, t } = make();
    t.push("v0");
    vi.advanceTimersByTime(10);
    t.push("v1");
    vi.advanceTimersByTime(10);
    t.push("v2");
    vi.advanceTimersByTime(13); // t = 33
    expect(calls).toEqual([
      [0, "v0"],
      [33, "v2"],
    ]);
    vi.advanceTimersByTime(7); // t = 40
    t.push("v3");
    expect(calls).toHaveLength(2);
    vi.advanceTimersByTime(26); // t = 66
    expect(calls).toEqual([
      [0, "v0"],
      [33, "v2"],
      [66, "v3"],
    ]);
    vi.advanceTimersByTime(1000);
    expect(calls).toHaveLength(3);
  });

  it("fires immediately again once a quiet window has passed", () => {
    const { calls, t } = make();
    t.push("a");
    vi.advanceTimersByTime(50);
    t.push("b");
    expect(calls).toEqual([
      [0, "a"],
      [50, "b"],
    ]);
  });

  it("flush() fires the pending value immediately, once", () => {
    const { calls, t } = make();
    t.push("a");
    vi.advanceTimersByTime(5);
    t.push("b");
    t.flush();
    expect(calls).toEqual([
      [0, "a"],
      [5, "b"],
    ]);
    vi.advanceTimersByTime(100);
    t.flush();
    expect(calls).toHaveLength(2);
  });

  it("cancel() drops the pending value", () => {
    const { calls, t } = make();
    t.push("a");
    t.push("b");
    t.cancel();
    vi.advanceTimersByTime(100);
    expect(calls).toEqual([[0, "a"]]);
  });

  it("defaults to performance.now without an illegal-invocation error", () => {
    const fn = vi.fn();
    const t = createThrottle(fn, 33);
    expect(() => t.push(1)).not.toThrow();
    expect(fn).toHaveBeenCalledWith(1);
    t.cancel();
  });
});
