import type * as Y from "yjs";
import { CUSTOM_DELETED_KIND } from "../domain/componentDefs";
import { resolveKind } from "../domain/kinds";
import { GROUP_KIND, NOTE_KIND, isConnectableKind, type Topology, TopologyEdge, TopologyNode } from "../domain/topology";
import { getBoardMaps } from "./board";
import { readEdge, readNodeData, readNodeFields, readNodeId, readNodeMap, type NodeFields } from "./guards";
import { IMPORT_ORIGIN } from "./origins";
import { getDefsMap } from "./componentDefs";
import { createNodeMap } from "./nodes";

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function validParentId(
  parentId: string | null,
  kind: string,
  id: string,
  isGroup: (id: string) => boolean,
): string | null {
  if (parentId === null || kind === GROUP_KIND || parentId === id || !isGroup(parentId)) return null;
  return parentId;
}

export function docToTopology(doc: Y.Doc): Topology {
  const { nodes, edges } = getBoardMaps(doc);
  const defs = getDefsMap(doc);
  const outNodes: TopologyNode[] = [];
  // Concurrent peer edits can leave dangling refs or malformed values; export only a valid view.
  const fields = new Map<string, NodeFields>();
  const nodeMaps = new Map<string, Y.Map<unknown>>();
  nodes.forEach((value, id) => {
    // A non-map entry, or one under a key that is not an element id, is not a node: skip it.
    const node = readNodeId(id) === null ? null : readNodeMap(value);
    if (!node) return;
    nodeMaps.set(id, node);
    fields.set(id, readNodeFields(node));
  });
  const isGroup = (id: string) => fields.get(id)?.kind === GROUP_KIND;
  nodeMaps.forEach((node, id) => {
    const f = fields.get(id)!;
    // A def deleted (or made invalid) by a peer, or an unknown kind: export the orphan as customDeleted.
    const kind = resolveKind(f.kind, defs) ? f.kind : CUSTOM_DELETED_KIND;
    const { text, ...data } = readNodeData(node.get("data"));
    const out: TopologyNode = {
      id,
      kind,
      role: resolveKind(kind, defs)?.role ?? null,
      ...data,
      position: f.position,
      parentId: validParentId(f.parentId, kind, id, isGroup),
      size: f.size,
    };
    if (kind === NOTE_KIND && text !== undefined) out.text = text;
    outNodes.push(out);
  });
  const outEdges: TopologyEdge[] = [];
  edges.forEach((value, key) => {
    const e = readEdge(value);
    if (!e || e.id !== key) return;
    const s = fields.get(e.source);
    const t = fields.get(e.target);
    if (!s || !t || !isConnectableKind(s.kind) || !isConnectableKind(t.kind)) return;
    const edge: TopologyEdge = { id: e.id, source: e.source, target: e.target, kind: e.kind };
    if (e.label !== undefined) edge.label = e.label;
    outEdges.push(edge);
  });
  const outDefs = [...defs.values()].map((d) => structuredClone(d)).sort(byId);
  return { version: 1, nodes: outNodes.sort(byId), edges: outEdges.sort(byId), componentDefs: outDefs };
}

/** Replace the whole board with an already-validated topology, in one transaction. */
export function loadTopology(doc: Y.Doc, topology: Topology): void {
  const { nodes, edges, componentDefs } = getBoardMaps(doc);
  doc.transact(() => {
    for (const id of [...nodes.keys()]) nodes.delete(id);
    for (const id of [...edges.keys()]) edges.delete(id);
    for (const id of [...componentDefs.keys()]) componentDefs.delete(id);
    for (const d of topology.componentDefs) componentDefs.set(d.id, structuredClone(d));
    for (const n of topology.nodes) {
      const data: Record<string, unknown> = {
        label: n.label,
        rps: n.rps,
        capacityRps: n.capacityRps,
        replicas: n.replicas,
        notes: n.notes,
      };
      if (n.text !== undefined) data.text = n.text;
      nodes.set(
        n.id,
        createNodeMap({
          kind: n.kind,
          position: n.position,
          parentId: n.parentId,
          size: n.size ?? null,
          data,
        }),
      );
    }
    for (const e of topology.edges) {
      const rec = { id: e.id, source: e.source, target: e.target, kind: e.kind };
      edges.set(e.id, e.label !== undefined ? { ...rec, label: e.label } : rec);
    }
  }, IMPORT_ORIGIN);
}
