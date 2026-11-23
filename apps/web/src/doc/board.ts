import type * as Y from "yjs";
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
 * critiques: critic issues keyed by fingerprint, each a plain JSON CritiqueIssue
 * replaced whole; outside the UndoManager scope.
 */
export function getBoardMaps(doc: Y.Doc): {
  /** Values should be node Y.Maps, but a peer can write anything: read through readNodeMap. */
  nodes: Y.Map<unknown>;
  /** Values should be EdgeRecords, but a peer can write anything: read through readEdge. */
  edges: Y.Map<unknown>;
  meta: Y.Map<unknown>;
  /** Values should be ComponentDefs, but a peer can write anything: read through readDef/validDefs. */
  componentDefs: Y.Map<unknown>;
  /** Values should be CritiqueIssues, but a peer can write anything: read through readIssue/readIssues. */
  critiques: Y.Map<unknown>;
} {
  return {
    nodes: doc.getMap("nodes"),
    edges: doc.getMap("edges"),
    meta: doc.getMap("meta"),
    componentDefs: doc.getMap("componentDefs"),
    critiques: doc.getMap("critiques"),
  };
}
