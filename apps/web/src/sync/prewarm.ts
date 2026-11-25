import { resolveWsUrl } from "./wsUrl";

/**
 * The ws-server's `/health` URL over HTTP(S) for a ws:/wss: base URL (as
 * `resolveWsUrl` returns it): fetching it wakes a server that sleeps when idle.
 */
export function healthUrlFor(wsUrl: string): string {
  const url = new URL(wsUrl);
  const protocol = url.protocol === "wss:" ? "https:" : "http:";
  return `${protocol}//${url.host}/health`;
}

/**
 * The ws-server URL the landing page pre-warms: only for a server that sleeps
 * when idle (`WS_SERVER_SLEEPS=true`) and an explicit, valid `WS_URL`. Unset
 * or invalid gives null rather than the localhost default, so visitors'
 * browsers never fetch their own localhost.
 */
export function prewarmWsUrl(env: { WS_SERVER_SLEEPS?: string; WS_URL?: string }): string | null {
  if (env.WS_SERVER_SLEEPS !== "true" || !env.WS_URL?.trim()) return null;
  let valid = true;
  const url = resolveWsUrl(env.WS_URL, () => {
    valid = false;
  });
  return valid ? url : null;
}
