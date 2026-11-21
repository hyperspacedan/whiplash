export const DEFAULT_WS_URL = "ws://localhost:1234";

/**
 * The ws-server base URL from the raw `WS_URL` env value. Unset or blank means
 * the default. Anything that isn't an absolute ws:/wss: URL also falls back to
 * the default (and `onInvalid` is told), because `new WebSocket(bad)` throws
 * synchronously and would take the client down. Trailing slashes are dropped,
 * since the provider appends `/<room>`.
 */
export function resolveWsUrl(raw: string | undefined, onInvalid: (raw: string) => void = () => {}): string {
  const value = raw?.trim() ?? "";
  if (value === "") return DEFAULT_WS_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    onInvalid(value);
    return DEFAULT_WS_URL;
  }
  if (url.protocol !== "ws:" && url.protocol !== "wss:") {
    onInvalid(value);
    return DEFAULT_WS_URL;
  }
  return value.replace(/\/+$/, "");
}
