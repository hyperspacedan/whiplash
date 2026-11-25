/**
 * What the top-bar pill shows. `waking` is only shown for a server that sleeps
 * when idle, before the session's first connection (see `wakingStatus`).
 */
export type ConnectionStatus = "connecting" | "connected" | "offline" | "waking";

/** How long a sleeping server gets to wake before the pill falls back to Offline. */
export const WAKE_FALLBACK_MS = 90_000;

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

/**
 * The status to show for a server that may be asleep (`sleeps`): until a
 * connection has synced in this session (`opened`) and while the wake window
 * (`WAKE_FALLBACK_MS`) hasn't run out, a not-yet-connected status reads
 * `waking`. After that, or without `sleeps`, `status` is shown unchanged.
 */
export function wakingStatus(
  status: ConnectionStatus,
  wake: { sleeps: boolean; opened: boolean; expired: boolean },
): ConnectionStatus {
  if (!wake.sleeps || wake.opened || wake.expired) return status;
  return status === "offline" || status === "connecting" ? "waking" : status;
}
