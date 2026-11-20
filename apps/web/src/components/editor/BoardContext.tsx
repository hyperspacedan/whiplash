"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type * as Y from "yjs";
import { createFlowStore, type FlowStore } from "../../doc/flowStore";
import { createBoardUndoManager } from "../../doc/undo";

/**
 * `undo` is null until the provider's effect has run (it registers doc
 * listeners, so it is never created during render). Undo/redo callers treat
 * null as "not ready" and no-op.
 */
export type Board = {
  doc: Y.Doc;
  store: FlowStore;
  undo: Y.UndoManager | null;
  /** Close the current undo step: call after every discrete gesture so the next edit never merges into it. */
  endGesture: () => void;
};

const BoardContext = createContext<Board | null>(null);

/**
 * Owns the flow store + undo manager for one Y.Doc.
 * - The flow store is safe to create during render: it attaches doc observers
 *   only while it has subscribers, so an abandoned render leaks nothing.
 * - The undo manager registers doc listeners, so it lives in an effect and is
 *   destroyed on unmount / doc change.
 */
export function BoardProvider({ doc, children }: { doc: Y.Doc; children: ReactNode }) {
  const store = useMemo(() => createFlowStore(doc), [doc]);
  // Service object only (never nodes/edges); set from the effect that owns it.
  const [undoState, setUndoState] = useState<{ doc: Y.Doc; undo: Y.UndoManager } | null>(null);

  useEffect(() => () => store.destroy(), [store]);

  useEffect(() => {
    const undo = createBoardUndoManager(doc);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- publishing an effect-owned external resource
    setUndoState({ doc, undo });
    return () => undo.destroy();
  }, [doc]);

  const undo = undoState?.doc === doc ? undoState.undo : null;
  const board = useMemo<Board>(
    () => ({ doc, store, undo, endGesture: () => undo?.stopCapturing() }),
    [doc, store, undo],
  );
  return <BoardContext.Provider value={board}>{children}</BoardContext.Provider>;
}

export function useBoard(): Board {
  const board = useContext(BoardContext);
  if (!board) throw new Error("useBoard must be used inside <BoardProvider>");
  return board;
}
