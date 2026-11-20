"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type * as Y from "yjs";
import { createFlowStore, type FlowStore } from "../../doc/flowStore";
import { createBoardUndoManager } from "../../doc/undo";

export type Board = { doc: Y.Doc; store: FlowStore; undo: Y.UndoManager };

const BoardContext = createContext<Board | null>(null);

const destroyed = new WeakSet<Board>();

function createBoard(doc: Y.Doc): Board {
  return { doc, store: createFlowStore(doc), undo: createBoardUndoManager(doc) };
}

function destroyBoard(board: Board) {
  destroyed.add(board);
  board.store.destroy();
  board.undo.destroy();
}

/**
 * Owns the flow store + undo manager for one Y.Doc: created once per doc,
 * destroyed on unmount or doc change. The board is created during the first
 * render so the server/first paint is complete; StrictMode's simulated
 * unmount/remount (or a doc swap) recreates it in the effect.
 */
export function BoardProvider({ doc, children }: { doc: Y.Doc; children: ReactNode }) {
  // Holds service objects only, never nodes/edges (those live in the doc).
  const [board, setBoard] = useState<Board>(() => createBoard(doc));

  useEffect(() => {
    if (board.doc !== doc || destroyed.has(board)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- re-create external resources after a remount/doc swap
      setBoard(createBoard(doc));
      return;
    }
    return () => destroyBoard(board);
  }, [board, doc]);

  if (board.doc !== doc) return null;
  return <BoardContext.Provider value={board}>{children}</BoardContext.Provider>;
}

export function useBoard(): Board {
  const board = useContext(BoardContext);
  if (!board) throw new Error("useBoard must be used inside <BoardProvider>");
  return board;
}
