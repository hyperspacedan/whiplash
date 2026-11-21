import { nanoid } from "nanoid";
import type * as Y from "yjs";
import { isConnectableKind, type EdgeKind } from "../domain/topology";
import { getBoardMaps } from "./board";
import { readEdge, readNodeFields, readNodeMap } from "./guards";
import { LOCAL_ORIGIN } from "./origins";

export function addEdge(
  doc: Y.Doc,
  input: { source: string; target: string; kind?: EdgeKind },
  origin: unknown = LOCAL_ORIGIN,
): string | null {
  const { nodes, edges } = getBoardMaps(doc);
  const kind = input.kind ?? "traffic";
  const source = readNodeMap(nodes.get(input.source));
  const target = readNodeMap(nodes.get(input.target));
  if (!source || !target) return null;
  // Notes and groups annotate the board; they never carry traffic.
  if (!isConnectableKind(readNodeFields(source).kind) || !isConnectableKind(readNodeFields(target).kind)) return null;
  for (const value of edges.values()) {
    const e = readEdge(value);
    if (e && e.source === input.source && e.target === input.target && e.kind === kind) return null;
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
  // An invalid record from a peer is left alone rather than spread back.
  const e = readEdge(edges.get(id));
  if (!e) return;
  doc.transact(() => edges.set(id, { ...e, kind }), origin);
}

export function setEdgeLabel(doc: Y.Doc, id: string, label: string, origin: unknown = LOCAL_ORIGIN): void {
  const { edges } = getBoardMaps(doc);
  const e = readEdge(edges.get(id));
  if (!e) return;
  doc.transact(() => edges.set(id, { ...e, label }), origin);
}
