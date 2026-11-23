import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rateLimit.server";

const MIN = 60_000;

describe("createRateLimiter", () => {
  it("11th request in 10 min is refused with retryAfterSec; window slides", () => {
    const rl = createRateLimiter({});
    const t0 = 1_000_000;
    // 10 requests spread one minute apart: t0, t0+1m, ..., t0+9m.
    for (let i = 0; i < 10; i++) expect(rl.take("1.2.3.4", t0 + i * MIN)).toEqual({ ok: true });

    // The 11th, 30 s after the 10th, is refused until the first request leaves the window.
    const now = t0 + 9 * MIN + 30_000;
    const r = rl.take("1.2.3.4", now);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.retryAfterSec).toBe(Math.ceil((t0 + 10 * MIN - now) / 1000)); // 30 s

    // A refused take is not counted. Another key is independent.
    expect(rl.take("5.6.7.8", now)).toEqual({ ok: true });

    // Just before the first request expires: still refused. Exactly at expiry: allowed (slides).
    expect(rl.take("1.2.3.4", t0 + 10 * MIN - 1).ok).toBe(false);
    expect(rl.take("1.2.3.4", t0 + 10 * MIN)).toEqual({ ok: true });
    // Now full again until the second original request (t0+1m) expires.
    const r2 = rl.take("1.2.3.4", t0 + 10 * MIN + 1000);
    expect(r2).toEqual({ ok: false, retryAfterSec: 59 });
  });

  it("respects custom limit/window and never reports retryAfterSec below 1", () => {
    const rl = createRateLimiter({ limit: 2, windowMs: 1000 });
    expect(rl.take("k", 0).ok).toBe(true);
    expect(rl.take("k", 0).ok).toBe(true);
    expect(rl.take("k", 999)).toEqual({ ok: false, retryAfterSec: 1 });
    expect(rl.take("k", 1000).ok).toBe(true);
  });

  it("evicts keys whose window is empty", () => {
    const rl = createRateLimiter({ limit: 3, windowMs: 1000 });
    for (let i = 0; i < 50; i++) rl.take(`ip-${i}`, 0);
    expect(rl.size()).toBe(50);
    rl.take("late", 5000);
    expect(rl.size()).toBe(1);
  });
});
