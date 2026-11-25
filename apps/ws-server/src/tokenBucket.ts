export interface TokenBucket {
  /** Spends `n` tokens if that many are available; refused takes spend nothing. */
  take(n: number): boolean;
}

/**
 * Starts full with `burst` tokens and refills at `rate` tokens per second,
 * never above `burst`. `now` is in milliseconds.
 */
export function createTokenBucket(
  rate: number,
  burst: number,
  now: () => number = () => performance.now(),
): TokenBucket {
  let tokens = burst;
  let last = now();
  return {
    take(n) {
      const t = now();
      tokens = Math.min(burst, tokens + ((t - last) * rate) / 1000);
      last = t;
      if (n > tokens) return false;
      tokens -= n;
      return true;
    },
  };
}
