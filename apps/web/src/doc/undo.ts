import * as Y from "yjs";
import { getBoardMaps } from "./board";
import { IMPORT_ORIGIN, LOCAL_ORIGIN } from "./origins";

/** Origins whose changes are undoable. Later phases add FIX_ORIGIN here. */
export const UNDO_TRACKED_ORIGINS: Set<unknown> = new Set([LOCAL_ORIGIN, IMPORT_ORIGIN]);

export function createBoardUndoManager(doc: Y.Doc): Y.UndoManager {
  const { nodes, edges, componentDefs } = getBoardMaps(doc);
  return new Y.UndoManager([nodes, edges, componentDefs], {
    // Yjs mutates the set it is given (adds the manager itself); pass a copy.
    trackedOrigins: new Set(UNDO_TRACKED_ORIGINS),
    captureTimeout: CAPTURE_TIMEOUT_MS,
  });
}

export const CAPTURE_TIMEOUT_MS = 500;
/** While a pointer gesture is in progress, nothing may close its undo step but the gesture's end. */
const SUSPENDED_CAPTURE_TIMEOUT_MS = 24 * 60 * 60 * 1000;

export type GestureController = {
  /** Close the current undo step: call after every discrete gesture. */
  endGesture(): void;
  /** Start a drag/resize: closes the previous step and stops time-based splitting until the end. */
  beginContinuousGesture(): void;
  /** End a drag/resize: restores time-based capture and closes the step. */
  endContinuousGesture(): void;
};

/**
 * Undo-step boundaries for UI gestures. React Flow emits no changes while the
 * pointer is still, so a drag that pauses longer than the capture timeout
 * would otherwise split into several undo steps.
 *
 * `flushWrites` runs before every boundary so writes still buffered for the
 * next frame (the flow store's coalesced drag/resize ticks) land in the step
 * they belong to.
 */
export function createGestureController(undo: Y.UndoManager | null, flushWrites: () => void = () => {}): GestureController {
  return {
    endGesture() {
      flushWrites();
      undo?.stopCapturing();
    },
    beginContinuousGesture() {
      flushWrites();
      if (!undo) return;
      undo.stopCapturing();
      undo.captureTimeout = SUSPENDED_CAPTURE_TIMEOUT_MS;
    },
    endContinuousGesture() {
      flushWrites();
      if (!undo) return;
      undo.captureTimeout = CAPTURE_TIMEOUT_MS;
      undo.stopCapturing();
    },
  };
}
