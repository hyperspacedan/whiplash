import * as decoding from "lib0/decoding";
import type { WebsocketProvider } from "y-websocket";

/**
 * The ws-server's refusal message (its `messageRefusal`): a close code and
 * reason, sent as data just before it closes the connection. Some proxies
 * (Render's) pass data frames but drop the server's close frame, so without
 * it the client sees only an abnormal close (1006) about 20 s later and never
 * learns why.
 */
export const MESSAGE_REFUSAL = 100;

/**
 * Handles the refusal message by closing the socket through y-websocket's own
 * close path, with the server's code and reason, exactly as if the close frame
 * had arrived: `shouldReconnect`, `connection-close` and `closed` all see the
 * real code. The handler then detaches, so a close frame that does arrive
 * later is ignored.
 */
export function installRefusalHandler(provider: WebsocketProvider): void {
  provider.messageHandlers[MESSAGE_REFUSAL] = (_encoder, decoder, p) => {
    const code = decoding.readVarUint(decoder);
    const reason = decoding.readVarString(decoder);
    const ws = p.ws;
    ws?.onclose?.call(ws, { code, reason, wasClean: true } as CloseEvent);
  };
}
