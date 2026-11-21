/** What the top-bar pill shows. */
export type ConnectionStatus = "connecting" | "connected" | "offline";

/** y-websocket `status` event values, plus `closed` (a permanent close, e.g. 4400). */
export type ProviderStatusEvent = "connected" | "connecting" | "disconnected" | "closed";

/**
 * Folds provider events into the pill status. Once offline, reconnect attempts
 * (`connecting`) keep showing offline until a connection actually opens, so the
 * pill doesn't flicker through the provider's backoff loop.
 */
export function nextStatus(prev: ConnectionStatus, event: ProviderStatusEvent): ConnectionStatus {
  switch (event) {
    case "connected":
      return "connected";
    case "disconnected":
    case "closed":
      return "offline";
    case "connecting":
      return prev === "offline" ? "offline" : "connecting";
  }
}
