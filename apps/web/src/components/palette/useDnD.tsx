"use client";

import { useReactFlow, type XYPosition } from "@xyflow/react";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { addNode, DEFAULT_GROUP_SIZE } from "../../doc/nodes";
import { GROUP_KIND, NOTE_KIND } from "../../domain/topology";
import { useBoard } from "../editor/BoardContext";

/** Approximate rendered sizes, used to centre a new node on the drop point. */
function footprint(kind: string): { w: number; h: number } {
  if (kind === GROUP_KIND) return DEFAULT_GROUP_SIZE;
  if (kind === NOTE_KIND) return { w: 200, h: 120 };
  return { w: 216, h: 54 };
}

export type DragGhost = { kind: string; x: number; y: number };

/**
 * Pointer-events drag-and-drop from the palette onto the canvas, after React
 * Flow's DnD example: capture the pointer on the palette item, follow it with
 * a ghost, and on release drop only if `elementFromPoint` is inside `.react-flow`.
 * The drop writes straight to the Y.Doc via `addNode`.
 */
export function useDnD() {
  const { screenToFlowPosition, getInternalNode } = useReactFlow();
  const { doc, store } = useBoard();
  // Per-user UI state (the drag ghost), never board content.
  const [ghost, setGhost] = useState<DragGhost | null>(null);
  const kindRef = useRef<string | null>(null);

  const dropAt = useCallback(
    (kind: string, point: XYPosition) => {
      const size = footprint(kind);
      let position = { x: point.x - size.w / 2, y: point.y - size.h / 2 };
      let parentId: string | null = null;

      if (kind !== GROUP_KIND) {
        // Topmost group whose absolute bounds contain the drop point becomes the parent.
        const groups = store.getSnapshot().nodes.filter((n) => n.type === "group");
        for (let i = groups.length - 1; i >= 0; i--) {
          const g = getInternalNode(groups[i].id);
          if (!g) continue;
          const { x, y } = g.internals.positionAbsolute;
          const w = g.measured.width ?? g.width ?? 0;
          const h = g.measured.height ?? g.height ?? 0;
          if (point.x >= x && point.x <= x + w && point.y >= y && point.y <= y + h) {
            parentId = g.id;
            position = { x: position.x - x, y: position.y - y };
            break;
          }
        }
      }

      const id = addNode(doc, { kind, position, parentId });
      store.setSelection([id], []);
      return id;
    },
    [doc, store, getInternalNode],
  );

  const onPointerDown = useCallback((kind: string, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    kindRef.current = kind;
    setGhost({ kind, x: event.clientX, y: event.clientY });
  }, []);

  const dragging = ghost !== null;
  useEffect(() => {
    if (!dragging) return;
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
      if (kind && onPane) {
        dropAt(kind, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      }
      end();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") end();
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", end);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", end);
      document.removeEventListener("keydown", onKey);
    };
  }, [dragging, dropAt, screenToFlowPosition]);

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

  return { ghost, onPointerDown, addAtViewportCentre };
}
