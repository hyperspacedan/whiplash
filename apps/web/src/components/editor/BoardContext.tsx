"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Awareness } from "y-protocols/awareness";
import type { WebsocketProvider } from "y-websocket";
import type * as Y from "yjs";
import { createCritiqueStore, type CritiqueStore } from "../../doc/critiqueStore";
import { createDefsStore, type DefsStore } from "../../doc/defsStore";
import { createFlowStore, type FlowStore } from "../../doc/flowStore";
import { createBoardUndoManager, createGestureController, type GestureController } from "../../doc/undo";
import type { AwarenessState } from "../../presence/awarenessState";
import { loadIdentity, sessionStorageOrNull } from "../../presence/identity";

/**
 * `undo` is null until the provider's effect has run (it registers doc
 * listeners, so it is never created during render). Undo/redo callers treat
 * null as "not ready" and no-op; the gesture helpers no-op too.
 * `provider`/`awareness` are null when the doc isn't synced (e.g. a bare mount).
 */
export type Board = {
  doc: Y.Doc;
  store: FlowStore;
  /** The board's valid component definitions; read through useComponentDefs / useComponentDef. */
  defs: DefsStore;
  /** The board's critique issues, flags and hover; read through the critique hooks. */
  critiques: CritiqueStore;
  undo: Y.UndoManager | null;
  provider: WebsocketProvider | null;
  awareness: Awareness | null;
} & GestureController;

const BoardContext = createContext<Board | null>(null);

/**
 * Owns the flow, defs and critique stores + undo manager for one Y.Doc.
 * - The flow, defs and critique stores are safe to create during render: they attach doc
 *   observers only while they have subscribers, so an abandoned render leaks nothing.
 * - The undo manager registers doc listeners, so it lives in an effect and is
 *   destroyed on unmount / doc change.
 */
export function BoardProvider({
  doc,
  provider = null,
  children,
}: {
  doc: Y.Doc;
  provider?: WebsocketProvider | null;
  children: ReactNode;
}) {
  // Service objects only (never nodes/edges), keyed by doc; lazy init so they are created once per doc.
  const [storeState, setStoreState] = useState(() => createStores(doc));
  let { store, defs, critiques } = storeState;
  if (storeState.doc !== doc) {
    // Doc changed: replace the stores during render (safe: observers attach lazily on subscribe).
    const next = createStores(doc);
    ({ store, defs, critiques } = next);
    setStoreState(next);
  }
  // Service object only (never nodes/edges); set from the effect that owns it.
  const [undoState, setUndoState] = useState<{ doc: Y.Doc; undo: Y.UndoManager } | null>(null);

  useEffect(() => () => store.destroy(), [store]);
  useEffect(() => () => defs.destroy(), [defs]);
  useEffect(() => () => critiques.destroy(), [critiques]);

  useEffect(() => {
    const undo = createBoardUndoManager(doc);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- publishing an effect-owned external resource
    setUndoState({ doc, undo });
    return () => undo.destroy();
  }, [doc]);

  // Announce this tab's identity as soon as the awareness exists; the cursor starts unknown.
  // Presence lives only in awareness, never in the Y.Doc.
  const awareness = provider?.awareness ?? null;
  useEffect(() => {
    if (!awareness) return;
    const { name, color } = loadIdentity(sessionStorageOrNull());
    awareness.setLocalState({ user: { name, color }, cursor: null } satisfies AwarenessState);
  }, [awareness]);

  const undo = undoState?.doc === doc ? undoState.undo : null;
  const gestures = useMemo(() => createGestureController(undo, store.flush), [undo, store]);
  // Unmount, or the undo manager being replaced/destroyed: never leave a drag's suspended capture timeout behind.
  useEffect(() => () => gestures.dispose(), [gestures]);
  const board = useMemo<Board>(
    () => ({
      doc,
      store,
      defs,
      critiques,
      undo,
      provider,
      awareness,
      endGesture: gestures.endGesture,
      beginContinuousGesture: gestures.beginContinuousGesture,
      endContinuousGesture: gestures.endContinuousGesture,
    }),
    [doc, store, defs, critiques, undo, provider, awareness, gestures],
  );
  return <BoardContext.Provider value={board}>{children}</BoardContext.Provider>;
}

function createStores(doc: Y.Doc) {
  return { doc, store: createFlowStore(doc), defs: createDefsStore(doc), critiques: createCritiqueStore(doc) };
}

export function useBoard(): Board {
  const board = useContext(BoardContext);
  if (!board) throw new Error("useBoard must be used inside <BoardProvider>");
  return board;
}
