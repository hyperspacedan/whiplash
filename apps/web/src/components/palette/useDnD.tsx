"use client";

import { useReactFlow, type XYPosition } from "@xyflow/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { getDefsMap } from "../../doc/componentDefs";
import { addNode, DEFAULT_GROUP_SIZE } from "../../doc/nodes";
import { resolveKind } from "../../domain/kinds";
import { GROUP_KIND, NOTE_KIND } from "../../domain/topology";
import { findGroupAt } from "../canvas/groupHit";
import { useBoard } from "../editor/BoardContext";
import type { ToastMessage } from "../ui/Toast";

/** Approximate rendered sizes, used to centre a new node on the drop point. */
function footprint(kind: string): { w: number; h: number } {
  if (kind === GROUP_KIND) return DEFAULT_GROUP_SIZE;
  if (kind === NOTE_KIND) return { w: 200, h: 120 };
  return { w: 216, h: 54 };
}

export type DragGhost = { kind: string; x: number; y: number };

/** Whether a palette drag is in progress, shared between the palette and editor-wide shortcuts. */
export type PaletteDragState = { isActive(): boolean; setActive(active: boolean): void };

const PaletteDragContext = createContext<PaletteDragState | null>(null);

/** Provides one palette-drag flag to the editor (per editor instance, not a module global). */
export function PaletteDragProvider({ children }: { children: ReactNode }) {
  // A service object (a mutable flag read at event time), not render state.
  const [state] = useState<PaletteDragState>(() => {
    let active = false;
    return { isActive: () => active, setActive: (a) => void (active = a) };
  });
  return <PaletteDragContext.Provider value={state}>{children}</PaletteDragContext.Provider>;
}

export function usePaletteDrag(): PaletteDragState {
  const state = useContext(PaletteDragContext);
  if (!state) throw new Error("usePaletteDrag must be used inside <PaletteDragProvider>");
  return state;
}

/**
 * Pointer-events drag-and-drop from the palette onto the canvas, after React
 * Flow's DnD example: capture the pointer on the palette item, follow it with
 * a ghost, and on release drop only if `elementFromPoint` is inside `.react-flow`.
 * The drop writes straight to the Y.Doc via `addNode`. A custom kind whose
 * definition is gone by drop time (deleted, or undone, by a peer mid-drag) is
 * skipped with a toast instead of throwing. Local undo/redo keys are ignored
 * while the ghost shows (`PaletteDragProvider` / `usePaletteDrag`).
 */
export function useDnD() {
  const { screenToFlowPosition, getInternalNode } = useReactFlow();
  const { doc, store, endGesture } = useBoard();
  const paletteDrag = usePaletteDrag();
  // Per-user UI state (the drag ghost), never board content.
  const [ghost, setGhost] = useState<DragGhost | null>(null);
  const kindRef = useRef<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastId = useRef(0);
  const dismissToast = useCallback(() => setToast(null), []);

  const dropAt = useCallback(
    (kind: string, point: XYPosition) => {
      if (!resolveKind(kind, getDefsMap(doc))) {
        setToast({ id: ++toastId.current, kind: "error", text: "That component was deleted" });
        return null;
      }
      const size = footprint(kind);
      let position = { x: point.x - size.w / 2, y: point.y - size.h / 2 };
      let parentId: string | null = null;

      if (kind !== GROUP_KIND) {
        const groups = store.getSnapshot().nodes.filter((n) => n.type === "group").map((n) => n.id);
        const hit = findGroupAt(groups, getInternalNode, point);
        if (hit) {
          parentId = hit.id;
          position = { x: position.x - hit.origin.x, y: position.y - hit.origin.y };
        }
      }

      endGesture();
      const id = addNode(doc, { kind, position, parentId });
      endGesture();
      store.setSelection([id], []);
      return id;
    },
    [doc, store, getInternalNode, endGesture],
  );

  const onPointerDown = useCallback(
    (kind: string, event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      kindRef.current = kind;
      paletteDrag.setActive(true);
      setGhost({ kind, x: event.clientX, y: event.clientY });
    },
    [paletteDrag],
  );

  const dragging = ghost !== null;
  useEffect(() => {
    if (!dragging) return;
    // Undo/redo shortcuts stay off while the ghost shows (see useUndoShortcuts).
    paletteDrag.setActive(true);
    const end = () => {
      kindRef.current = null;
      setGhost(null);
    };
    const onMove = (e: PointerEvent) => setGhost((g) => (g ? { ...g, x: e.clientX, y: e.clientY } : g));
    const onUp = (e: PointerEvent) => {
      const kind = kindRef.current;
      (e.target as Element | null)?.releasePointerCapture?.(e.pointerId);
      // The ghost is pointer-events:none, so it never shadows the real target.
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const onPane = !!under?.closest(".react-flow") && !under.closest(".react-flow__panel");
      try {
        if (kind && onPane) dropAt(kind, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      } finally {
        end();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") end();
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", end);
    document.addEventListener("keydown", onKey);
    return () => {
      paletteDrag.setActive(false);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", end);
      document.removeEventListener("keydown", onKey);
    };
  }, [dragging, dropAt, screenToFlowPosition, paletteDrag]);

  /** Keyboard alternative to dragging: drop at the centre of the visible canvas. */
  const addAtViewportCentre = useCallback(
    (kind: string) => {
      const el = document.querySelector(".react-flow");
      if (!el) return;
      const r = el.getBoundingClientRect();
      // Panels (MiniMap/Controls) never overlap the centre, so this always lands on the pane.
      dropAt(kind, screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }));
    },
    [dropAt, screenToFlowPosition],
  );

  return { ghost, onPointerDown, addAtViewportCentre, toast, dismissToast };
}
