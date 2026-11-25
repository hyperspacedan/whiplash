export const DEFAULT_WS_URL = "ws://localhost:1234";

/** `raw` with any userinfo (`user:pw@`) masked, so it is safe to log. */
function redact(raw: string): string {
  return raw.replace(/(^|\/\/)[^/?#@]*@/, "$1***@");
}

/**
 * The ws-server base URL from the raw `WS_URL` env value. Unset or blank means
 * the default. Anything that isn't a bare absolute ws:/wss: origin (no
 * credentials, path prefix, query or fragment) also falls back to the default
 * and `onInvalid` is told (with credentials masked), because `new
 * WebSocket(bad)` throws synchronously and would take the client down, and the
 * provider appends `/<room>` to the base. The result has no trailing slash.
 */
export function resolveWsUrl(raw: string | undefined, onInvalid: (raw: string) => void = () => {}): string {
  const value = raw?.trim() ?? "";
  if (value === "") return DEFAULT_WS_URL;
  const reject = () => {
    onInvalid(redact(value));
    return DEFAULT_WS_URL;
  };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return reject();
  }
  if (url.protocol !== "ws:" && url.protocol !== "wss:") return reject();
  if (url.username !== "" || url.password !== "" || value.includes("@")) return reject();
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "" || /[?#]/.test(value)) return reject();
  return `${url.protocol}//${url.host}`;
}
