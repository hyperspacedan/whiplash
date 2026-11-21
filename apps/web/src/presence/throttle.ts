export type Throttle<T> = { push(v: T): void; flush(): void; cancel(): void };

/**
 * Leading + trailing throttle: `fn` runs at most once per `ms`, the first push
 * of a quiet window fires at once, and the trailing call always carries the
 * latest pushed value.
 */
export function createThrottle<T>(fn: (v: T) => void, ms: number, now: () => number = () => performance.now()): Throttle<T> {
  let last = -Infinity;
  let pending: { v: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const fire = (v: T) => {
    last = now();
    fn(v);
  };
  const firePending = () => {
    clear();
    if (!pending) return;
    const { v } = pending;
    pending = null;
    fire(v);
  };

  return {
    push(v) {
      const elapsed = now() - last;
      if (timer === null && elapsed >= ms) {
        fire(v);
        return;
      }
      pending = { v };
      if (timer === null) timer = setTimeout(firePending, ms - elapsed);
    },
    flush: firePending,
    cancel() {
      clear();
      pending = null;
    },
  };
}
