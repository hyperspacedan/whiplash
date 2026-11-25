/**
 * The ws-server's `/health` URL over HTTP(S) for a ws:/wss: base URL (as
 * `resolveWsUrl` returns it): fetching it wakes a server that sleeps when idle.
 */
export function healthUrlFor(wsUrl: string): string {
  const url = new URL(wsUrl);
  const protocol = url.protocol === "wss:" ? "https:" : "http:";
  return `${protocol}//${url.host}/health`;
}
