import "server-only";

/*
 * Design §4.5: per-IP limit on the server's own default provider, 10 per 10 minutes. A sliding
 * window log: each key keeps the timestamps of its accepted requests inside the window. In-memory
 * and per-process, which is enough for a single server instance.
 */

export type RateLimitResult = { ok: true } | { ok: false; retryAfterSec: number };

export type RateLimiter = {
  take(key: string, now?: number): RateLimitResult;
  /** Number of keys currently tracked (for tests and diagnostics). */
  size(): number;
};

export function createRateLimiter({ limit = 10, windowMs = 600_000 }: { limit?: number; windowMs?: number } = {}): RateLimiter {
  const hits = new Map<string, number[]>();
  let lastSweep = -Infinity;

  /** Drop timestamps that have left the window; returns the live ones. */
  const prune = (key: string, now: number): number[] => {
    const list = hits.get(key);
    if (!list) return [];
    const cutoff = now - windowMs;
    let i = 0;
    while (i < list.length && list[i] <= cutoff) i++;
    if (i > 0) list.splice(0, i);
    if (list.length === 0) hits.delete(key);
    return list;
  };

  /** At most once per window, evict every key whose window is empty. */
  const sweep = (now: number) => {
    if (now - lastSweep < windowMs) return;
    lastSweep = now;
    for (const key of [...hits.keys()]) prune(key, now);
  };

  return {
    take(key, now = Date.now()) {
      sweep(now);
      const live = prune(key, now);
      if (live.length >= limit) {
        const retryAfterSec = Math.max(1, Math.ceil((live[0] + windowMs - now) / 1000));
        return { ok: false, retryAfterSec };
      }
      if (live.length === 0) hits.set(key, [now]);
      else live.push(now);
      return { ok: true };
    },
    size: () => hits.size,
  };
}
