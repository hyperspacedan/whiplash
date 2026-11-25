/**
 * Wraps `log` so it writes at most one line per `intervalMs`. Lines in
 * between are dropped and counted; the next line written is preceded by
 * how many were dropped.
 */
export function createRateLimitedLog(
  log: (line: string) => void,
  intervalMs = 1000,
  now: () => number = () => Date.now(),
): (line: string) => void {
  let windowStart = -Infinity;
  let suppressed = 0;
  return (line) => {
    const t = now();
    if (t - windowStart < intervalMs) {
      suppressed++;
      return;
    }
    if (suppressed > 0) log(`ws-server: suppressed ${suppressed} log lines`);
    suppressed = 0;
    windowStart = t;
    log(line);
  };
}
