/**
 * Whether the provider should retry after the server closed the socket with
 * `code`. Permanent rejections stop retrying (the provider then emits
 * `closed`, which the status badge shows as Offline):
 * - 4400–4499: the server rejected the request itself (e.g. an invalid room);
 * - 1009: a message exceeded the server's 5 MiB `maxPayload` (a doc that
 *   large is rejected on every resync, so retrying only re-uploads it);
 * - 1003: the server cannot accept the data sent.
 */
export function shouldReconnect(code: number): boolean {
  return !(code >= 4400 && code < 4500) && code !== 1009 && code !== 1003;
}
