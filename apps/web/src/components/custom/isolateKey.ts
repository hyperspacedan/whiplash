import type { KeyboardEvent } from "react";

/**
 * Keys never leave the dialog: the canvas must not see Delete/Ctrl+Z/Escape while it is open.
 * Next hydrates the React root on `document`, where React Flow's key listeners also live, so
 * stopping propagation is not enough: stopImmediatePropagation also skips the other document
 * listeners (registered after React's root listener) and the window ones.
 */
export function isolateKey(e: KeyboardEvent) {
  e.stopPropagation();
  e.nativeEvent.stopImmediatePropagation();
}
