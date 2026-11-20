import { nanoid } from "nanoid";
import type * as Y from "yjs";
import { isConnectableKind, type EdgeKind } from "../domain/topology";
import { getBoardMaps } from "./board";
import { LOCAL_ORIGIN } from "./origins";

export function addEdge(
  doc: Y.Doc,
  input: { source: string; target: string; kind?: EdgeKind },
  origin: unknown = LOCAL_ORIGIN,
): string | null {
  const { nodes, edges } = getBoardMaps(doc);
  const kind = input.kind ?? "traffic";
  const source = nodes.get(input.source);
  const target = nodes.get(input.target);
  if (!source || !target) return null;
  // Notes and groups annotate the board; they never carry traffic.
  if (!isConnectableKind(source.get("kind") as string) || !isConnectableKind(target.get("kind") as string)) return null;
  for (const e of edges.values()) {
    if (e.source === input.source && e.target === input.target && e.kind === kind) return null;
  }
  const id = nanoid();
  doc.transact(() => edges.set(id, { id, source: input.source, target: input.target, kind }), origin);
  return id;
}

export function removeEdges(doc: Y.Doc, ids: string[], origin: unknown = LOCAL_ORIGIN): void {
  const { edges } = getBoardMaps(doc);
  doc.transact(() => {
    for (const id of ids) edges.delete(id);
  }, origin);
}

export function setEdgeKind(doc: Y.Doc, id: string, kind: EdgeKind, origin: unknown = LOCAL_ORIGIN): void {
  const { edges } = getBoardMaps(doc);
  const e = edges.get(id);
  if (!e) return;
  doc.transact(() => edges.set(id, { ...e, kind }), origin);
}

export function setEdgeLabel(doc: Y.Doc, id: string, label: string, origin: unknown = LOCAL_ORIGIN): void {
  const { edges } = getBoardMaps(doc);
  const e = edges.get(id);
  if (!e) return;
  doc.transact(() => edges.set(id, { ...e, label }), origin);
}
