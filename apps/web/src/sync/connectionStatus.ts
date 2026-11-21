/** What the top-bar pill shows. */
export type ConnectionStatus = "connecting" | "connected" | "offline";

/**
 * y-websocket provider events: the `status` values, `closed` (a permanent
 * close, e.g. 4400), and the socket-level `connection-error` /
 * `connection-close`, which are all a socket that never opened reports.
 */
export type ProviderStatusEvent =
  | "connected"
  | "connecting"
  | "disconnected"
  | "closed"
  | "connection-error"
  | "connection-close";

/**
 * Folds provider events into the pill status. Once offline, reconnect attempts
 * (`connecting`) keep showing offline until a connection actually opens, so the
 * pill doesn't flicker through the provider's backoff loop.
 *
 * y-websocket emits `disconnected` only after a connection had opened, so an
 * unreachable server is detected from a failed attempt instead: a
 * connection-error/-close while not connected, or a retry (`connecting`)
 * while still connecting. (The constructor's own initial `connecting` is
 * emitted before anyone can subscribe, so the store starts at "connecting".)
 */
export function nextStatus(prev: ConnectionStatus, event: ProviderStatusEvent): ConnectionStatus {
  switch (event) {
    case "connected":
      return "connected";
    case "disconnected":
    case "closed":
      return "offline";
    case "connection-error":
    case "connection-close":
      // While connected, `disconnected` follows and does the transition.
      return prev === "connected" ? "connected" : "offline";
    case "connecting":
      return prev === "connected" ? "connecting" : "offline";
  }
}
