import * as Y from "yjs";
import { getBoardMaps } from "./board";
import { IMPORT_ORIGIN, LOCAL_ORIGIN } from "./origins";

/** Origins whose changes are undoable. Later phases add FIX_ORIGIN here. */
export const UNDO_TRACKED_ORIGINS: Set<unknown> = new Set([LOCAL_ORIGIN, IMPORT_ORIGIN]);

export function createBoardUndoManager(doc: Y.Doc): Y.UndoManager {
  const { nodes, edges } = getBoardMaps(doc);
  return new Y.UndoManager([nodes, edges], {
    // Yjs mutates the set it is given (adds the manager itself); pass a copy.
    trackedOrigins: new Set(UNDO_TRACKED_ORIGINS),
    captureTimeout: 500,
  });
}
