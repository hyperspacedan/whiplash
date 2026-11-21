import type * as Y from "yjs";
import { CUSTOM_DELETED_KIND, parseCustomKind } from "../domain/componentDefs";
import { resolveKind } from "../domain/kinds";
import { GROUP_KIND, NOTE_KIND, isConnectableKind, type Topology, TopologyEdge, TopologyNode } from "../domain/topology";
import { getBoardMaps, type Size, type XY } from "./board";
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
  // Concurrent peer edits can leave dangling refs; export only a valid view.
  const isGroup = (id: string) => nodes.get(id)?.get("kind") === GROUP_KIND;
  nodes.forEach((node, id) => {
    const rawKind = node.get("kind") as string;
    // A peer may delete a def while another places an instance: export the orphan as customDeleted.
    const defId = parseCustomKind(rawKind);
    const kind = defId !== null && !defs.has(defId) ? CUSTOM_DELETED_KIND : rawKind;
    const data = (node.get("data") as Y.Map<unknown>).toJSON();
    const size = (node.get("size") as Size | null) ?? null;
    const position = node.get("position") as XY;
    const out: TopologyNode = {
      id,
      kind,
      role: resolveKind(kind, defs)?.role ?? null,
      label: data.label as string,
      position: { x: position.x, y: position.y },
      parentId: validParentId(node.get("parentId") as string | null, kind, id, isGroup),
      rps: (data.rps as number | null) ?? null,
      capacityRps: (data.capacityRps as number | null) ?? null,
      replicas: (data.replicas as number | undefined) ?? 1,
      notes: (data.notes as string | undefined) ?? "",
      size: size ? { w: size.w, h: size.h } : null,
    };
    if (kind === NOTE_KIND && typeof data.text === "string") out.text = data.text;
    outNodes.push(out);
  });
  const outEdges: TopologyEdge[] = [];
  edges.forEach((e) => {
    const s = nodes.get(e.source);
    const t = nodes.get(e.target);
    if (!s || !t) return;
    if (!isConnectableKind(s.get("kind") as string) || !isConnectableKind(t.get("kind") as string)) return;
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
