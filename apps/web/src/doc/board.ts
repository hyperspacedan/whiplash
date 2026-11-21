import type * as Y from "yjs";
import type { ComponentDef } from "../domain/componentDefs";
import type { EdgeKind } from "../domain/topology";

export type EdgeRecord = {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  label?: string;
};

export type XY = { x: number; y: number };
export type Size = { w: number; h: number };

/**
 * Root maps of the board doc. Per-node Y.Map keys: kind, position ({x,y}),
 * parentId (string|null), size ({w,h}|null), data (nested Y.Map of NodeData fields).
 * Position/size are plain JSON replaced whole; data fields merge per-key.
 * componentDefs: board-scoped custom component definitions keyed by def id,
 * each a plain JSON ComponentDef replaced whole on save (no nested Y types).
 */
export function getBoardMaps(doc: Y.Doc): {
  nodes: Y.Map<Y.Map<unknown>>;
  edges: Y.Map<EdgeRecord>;
  meta: Y.Map<unknown>;
  componentDefs: Y.Map<ComponentDef>;
} {
  return {
    nodes: doc.getMap("nodes") as Y.Map<Y.Map<unknown>>,
    edges: doc.getMap("edges") as Y.Map<EdgeRecord>,
    meta: doc.getMap("meta"),
    componentDefs: doc.getMap("componentDefs") as Y.Map<ComponentDef>,
  };
}
