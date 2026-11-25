/**
 * Whether the provider should retry after the server closed the socket with
 * `code`. Permanent rejections stop retrying (the provider then emits
 * `closed`, which the status badge shows as Offline):
 * - 4400–4499: the server rejected the request itself (invalid room, origin,
 *   rate limit, connection cap);
 * - 4503: server busy; retried after a cool-down instead (see `cooldownMs`);
 * - 1009: a message exceeded the server's 5 MiB `maxPayload` (a doc that
 *   large is rejected on every resync, so retrying only re-uploads it);
 * - 1003: the server cannot accept the data sent.
 */
export function shouldReconnect(code: number): boolean {
  return !(code >= 4400 && code < 4500) && code !== 4503 && code !== 1009 && code !== 1003;
}

/**
 * Cool-down before retrying after a transient rejection (4429, 4503): the
 * client reconnects after each such close, so it retries every 10 s while the
 * server keeps refusing. Null for other codes.
 */
export function cooldownMs(code: number): number | null {
  return code === 4429 || code === 4503 ? 10_000 : null;
}
