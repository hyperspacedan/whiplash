import type { Connection, Edge, EdgeChange, Node, NodeChange } from "@xyflow/react";
import * as Y from "yjs";
import { CUSTOM_DELETED_KIND, customKind, parseCustomKind, type ComponentDef } from "../domain/componentDefs";
import { resolveKind, type KindVisual, type ResolvedKind } from "../domain/kinds";
import type { Role } from "../domain/roles";
import { GROUP_KIND, NOTE_KIND, isConnectableKind, type EdgeKind } from "../domain/topology";
import { getBoardMaps, type EdgeRecord, type Size, type XY } from "./board";
import { addEdge, removeEdges } from "./edges";
import { moveNode, removeNodes } from "./nodes";
import { LOCAL_ORIGIN } from "./origins";

export type FlowNodeData = {
  kind: string;
  role: Role | null;
  /** Resolved display name of the kind (catalog name, def name, "Custom (deleted)", ...). */
  name: string;
  visual: KindVisual;
  label: string;
  rps: number | null;
  capacityRps: number | null;
  replicas: number;
  notes: string;
  text?: string;
};
export type FlowEdgeData = { kind: EdgeKind; label?: string };
export type FlowNode = Node<FlowNodeData>;
export type FlowEdge = Edge<FlowEdgeData>;
export type FlowSnapshot = { nodes: FlowNode[]; edges: FlowEdge[] };

export interface FlowStore {
  subscribe(cb: () => void): () => void;
  getSnapshot(): FlowSnapshot;
  onNodesChange(changes: NodeChange[]): void;
  onEdgesChange(changes: EdgeChange[]): void;
  onConnect(c: Connection): void;
  setSelection(nodeIds: string[], edgeIds: string[]): void;
  destroy(): void;
}

type NodeEphemeral = {
  selected?: boolean;
  measured?: { width?: number; height?: number };
  dragging?: boolean;
  /** Live NodeResizer preview; cleared when the resize ends (the doc then holds the size). */
  resizing?: { width: number; height: number };
};

const UNKNOWN_VISUAL: KindVisual = { type: "icon", icon: "Box", accent: "zinc" };

/**
 * Render-time kind resolution. A `custom:` kind whose def is gone (a peer
 * deleted it concurrently) renders as customDeleted; nothing is written back.
 */
function resolveForRender(kind: string, defs: Pick<ReadonlyMap<string, ComponentDef>, "get">): ResolvedKind {
  const r = resolveKind(kind, defs);
  if (r) return r;
  if (parseCustomKind(kind) !== null) return resolveKind(CUSTOM_DELETED_KIND, defs)!;
  return { name: kind, role: null, description: "", visual: UNKNOWN_VISUAL };
}

export function createFlowStore(doc: Y.Doc): FlowStore {
  const { nodes, edges, componentDefs } = getBoardMaps(doc);
  // Live view: builds always resolve against the doc's current defs.
  const defs: Pick<ReadonlyMap<string, ComponentDef>, "get"> = componentDefs;

  // Ephemeral per-user layer (never in the doc).
  const nodeEph = new Map<string, NodeEphemeral>();
  const edgeSel = new Set<string>();

  const nodeCache = new Map<string, FlowNode>();
  /** kind -> ids of cached nodes of that kind; lets a def change find its instances without a scan. */
  const idsByKind = new Map<string, Set<string>>();
  const edgeCache = new Map<string, FlowEdge>();
  const listeners = new Set<() => void>();
  let snapshot: FlowSnapshot = { nodes: [], edges: [] };
  let nodesDirty = true;
  let edgesDirty = true;

  const isGroup = (n: Y.Map<unknown> | undefined) => !!n && n.get("kind") === GROUP_KIND;

  function cacheNode(id: string, node: FlowNode) {
    const prevKind = nodeCache.get(id)?.data.kind;
    const kind = node.data.kind;
    if (prevKind !== kind) {
      if (prevKind !== undefined) unindex(id, prevKind);
      let set = idsByKind.get(kind);
      if (!set) idsByKind.set(kind, (set = new Set()));
      set.add(id);
    }
    nodeCache.set(id, node);
  }

  function uncacheNode(id: string): boolean {
    const prev = nodeCache.get(id);
    if (!prev) return false;
    unindex(id, prev.data.kind);
    nodeCache.delete(id);
    return true;
  }

  function unindex(id: string, kind: string) {
    const set = idsByKind.get(kind);
    set?.delete(id);
    if (set?.size === 0) idsByKind.delete(kind);
  }

  function buildNode(id: string): FlowNode | undefined {
    const n = nodes.get(id);
    if (!n) return undefined;
    const kind = n.get("kind") as string;
    const rawParent = n.get("parentId") as string | null | undefined;
    const parentId = rawParent && kind !== GROUP_KIND && isGroup(nodes.get(rawParent)) ? rawParent : undefined;
    const d = ((n.get("data") as Y.Map<unknown> | undefined)?.toJSON() ?? {}) as Record<string, unknown>;
    const resolved = resolveForRender(kind, defs);
    const data: FlowNodeData = {
      kind,
      role: resolved.role,
      name: resolved.name,
      visual: resolved.visual,
      label: (d.label as string) ?? "",
      rps: (d.rps as number | null) ?? null,
      capacityRps: (d.capacityRps as number | null) ?? null,
      replicas: (d.replicas as number) ?? 1,
      notes: (d.notes as string) ?? "",
    };
    if (kind === NOTE_KIND) data.text = (d.text as string) ?? "";
    const pos = n.get("position") as XY;
    const node: FlowNode = {
      id,
      type: kind === NOTE_KIND ? "note" : kind === GROUP_KIND ? "group" : "component",
      position: { x: pos.x, y: pos.y },
      data,
    };
    if (parentId) node.parentId = parentId;
    if (kind === GROUP_KIND) {
      const size = n.get("size") as Size | null;
      if (size) {
        node.width = size.w;
        node.height = size.h;
      }
      node.zIndex = -1;
    }
    const eph = nodeEph.get(id);
    if (eph) {
      if (eph.selected !== undefined) node.selected = eph.selected;
      if (eph.measured) node.measured = eph.measured;
      if (eph.dragging !== undefined) node.dragging = eph.dragging;
      if (eph.resizing) {
        node.width = eph.resizing.width;
        node.height = eph.resizing.height;
      }
    }
    return node;
  }

  function buildEdge(id: string): FlowEdge | undefined {
    const e = edges.get(id) as EdgeRecord | undefined;
    if (!e) return undefined;
    const edge: FlowEdge = {
      id,
      source: e.source,
      target: e.target,
      type: e.kind,
      animated: e.kind === "traffic",
      data: e.label === undefined ? { kind: e.kind } : { kind: e.kind, label: e.label },
    };
    if (e.label !== undefined) edge.label = e.label;
    if (edgeSel.has(id)) edge.selected = true;
    return edge;
  }

  function refreshNodes(ids: Iterable<string>, structural: boolean) {
    const todo = new Set(ids);
    if (structural) {
      // Children's effective parentId depends on parent existence/kind.
      const direct = new Set(todo);
      nodes.forEach((n, id) => {
        const p = n.get("parentId");
        if (typeof p === "string" && direct.has(p)) todo.add(id);
      });
    }
    for (const id of todo) {
      const built = buildNode(id);
      if (built) cacheNode(id, built);
      else if (uncacheNode(id)) nodeEph.delete(id);
      nodesDirty = true;
    }
    if (structural) edgesDirty = true;
  }

  function refreshEdges(ids: Iterable<string>) {
    for (const id of ids) {
      const built = buildEdge(id);
      if (built) edgeCache.set(id, built);
      else {
        edgeCache.delete(id);
        edgeSel.delete(id);
      }
      edgesDirty = true;
    }
  }

  /** Edges render only between existing component nodes (notes/groups never carry traffic). */
  function connectable(id: string): boolean {
    const n = nodeCache.get(id);
    return !!n && isConnectableKind(n.data.kind);
  }

  function rebuildSnapshot() {
    let next = snapshot;
    if (nodesDirty) {
      const groups: FlowNode[] = [];
      const rest: FlowNode[] = [];
      nodes.forEach((_n, id) => {
        const c = nodeCache.get(id);
        if (c) (c.type === "group" ? groups : rest).push(c);
      });
      next = { ...next, nodes: [...groups, ...rest] };
      edgesDirty = true; // endpoint visibility may have changed
    }
    if (edgesDirty) {
      const list: FlowEdge[] = [];
      edges.forEach((_e, id) => {
        const c = edgeCache.get(id);
        if (!c) return;
        if (connectable(c.source) && connectable(c.target)) list.push(c);
        else if (edgeSel.delete(id)) edgeCache.set(id, buildEdge(id)!);
      });
      const prev = snapshot.edges;
      const same = prev.length === list.length && prev.every((e, i) => e === list[i]);
      if (!same) next = { ...next, edges: list };
    }
    nodesDirty = false;
    edgesDirty = false;
    if (next !== snapshot) {
      snapshot = next;
      return true;
    }
    return false;
  }

  let batching = 0;
  let pendingNotify = false;
  function flush() {
    if (batching > 0) {
      pendingNotify = true;
      return;
    }
    if (rebuildSnapshot() || pendingNotify) {
      pendingNotify = false;
      listeners.forEach((l) => l());
    }
  }
  function batch(fn: () => void) {
    // While detached the caches may lag the doc; catch up before layering ephemeral state.
    if (!observing && batching === 0) syncDetached();
    batching++;
    try {
      // One transaction: a multi-node drag tick is a single Yjs update / undo item.
      doc.transact(fn, LOCAL_ORIGIN);
    } finally {
      batching--;
    }
    flush();
  }

  const onNodesDeep = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    const ids = new Set<string>();
    let structural = false;
    for (const ev of events) {
      if (ev.path.length === 0) {
        for (const k of (ev as Y.YMapEvent<unknown>).keysChanged) ids.add(k);
        structural = true;
      } else {
        ids.add(ev.path[0] as string);
        // Only a kind change can alter which nodes count as valid parents.
        if (ev.path.length === 1 && (ev as Y.YMapEvent<unknown>).keysChanged.has("kind")) structural = true;
      }
    }
    refreshNodes(ids, structural);
    flush();
  };
  const onEdges = (ev: Y.YMapEvent<EdgeRecord>) => {
    refreshEdges(ev.keysChanged);
    flush();
  };
  const onDefs = (ev: Y.YMapEvent<ComponentDef>) => {
    const ids = new Set<string>();
    for (const defId of ev.keysChanged) {
      const kind = customKind(defId);
      // A node whose kind changed in the same transaction (removeComponentDef) is rebuilt by onNodesDeep.
      idsByKind.get(kind)?.forEach((id) => {
        if (nodes.get(id)?.get("kind") === kind) ids.add(id);
      });
    }
    refreshNodes(ids, false);
    flush();
  };

  // ---- Lazy doc observation ----
  // Observers attach on the first subscribe and detach after the last
  // unsubscribe, so creating a store (e.g. during a React render) has no side
  // effects on the doc. While detached, getSnapshot() re-syncs on demand by
  // comparing Yjs snapshots (state vector + delete set), keeping it stable.
  let observing = false;
  let syncedAt: Y.Snapshot | null = null;

  const sameJSON = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  /** Rebuild caches from the doc, keeping the identity of unchanged entries. */
  function fullSync() {
    for (const id of [...nodeCache.keys()]) {
      if (!nodes.has(id)) {
        uncacheNode(id);
        nodeEph.delete(id);
        nodesDirty = true;
      }
    }
    nodes.forEach((_n, id) => {
      const built = buildNode(id)!;
      const prev = nodeCache.get(id);
      if (!prev || !sameJSON(prev, built)) {
        cacheNode(id, built);
        nodesDirty = true;
      }
    });
    for (const id of [...edgeCache.keys()]) {
      if (!edges.has(id)) {
        edgeCache.delete(id);
        edgeSel.delete(id);
        edgesDirty = true;
      }
    }
    edges.forEach((_e, id) => {
      const built = buildEdge(id)!;
      const prev = edgeCache.get(id);
      if (!prev || !sameJSON(prev, built)) {
        edgeCache.set(id, built);
        edgesDirty = true;
      }
    });
  }

  function syncDetached() {
    const now = Y.snapshot(doc);
    if (!syncedAt || !Y.equalSnapshots(now, syncedAt)) {
      fullSync();
      syncedAt = now;
    }
    rebuildSnapshot();
  }

  function attach() {
    if (observing) return;
    syncDetached();
    nodes.observeDeep(onNodesDeep);
    edges.observe(onEdges);
    componentDefs.observe(onDefs);
    observing = true;
    syncedAt = null;
  }

  function detach() {
    if (!observing) return;
    nodes.unobserveDeep(onNodesDeep);
    edges.unobserve(onEdges);
    componentDefs.unobserve(onDefs);
    observing = false;
    syncedAt = Y.snapshot(doc); // caches are in sync with the doc right now
  }

  function setEph(id: string, patch: NodeEphemeral) {
    if (!nodes.has(id)) return;
    nodeEph.set(id, { ...nodeEph.get(id), ...patch });
    refreshNodes([id], false);
  }

  return {
    subscribe(cb) {
      attach();
      listeners.add(cb);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        listeners.delete(cb);
        if (listeners.size === 0) detach();
      };
    },
    getSnapshot() {
      if (!observing) syncDetached();
      return snapshot;
    },
    onNodesChange(changes) {
      batch(() => {
        for (const c of changes) {
          switch (c.type) {
            case "position":
              if (c.position) moveNode(doc, c.id, c.position);
              if (c.dragging !== undefined) setEph(c.id, { dragging: c.dragging });
              break;
            case "dimensions":
              if (c.resizing && c.setAttributes && c.dimensions) {
                setEph(c.id, { resizing: { width: c.dimensions.width, height: c.dimensions.height } });
              } else if (c.resizing === false && nodeEph.get(c.id)?.resizing) {
                setEph(c.id, { resizing: undefined });
              }
              if (c.dimensions) {
                const m = nodeEph.get(c.id)?.measured;
                if (m?.width !== c.dimensions.width || m?.height !== c.dimensions.height) {
                  setEph(c.id, { measured: { width: c.dimensions.width, height: c.dimensions.height } });
                }
              }
              break;
            case "select":
              setEph(c.id, { selected: c.selected });
              break;
            case "remove":
              removeNodes(doc, [c.id]);
              // Drop per-user state now; while detached no observer would.
              if (!nodes.has(c.id)) nodeEph.delete(c.id);
              break;
            default:
              break; // add/replace come through doc ops
          }
        }
      });
    },
    onEdgesChange(changes) {
      batch(() => {
        for (const c of changes) {
          if (c.type === "remove") removeEdges(doc, [c.id]);
          else if (c.type === "select") {
            if (c.selected) edgeSel.add(c.id);
            else edgeSel.delete(c.id);
            refreshEdges([c.id]);
          }
        }
      });
    },
    onConnect(c) {
      if (c.source && c.target) addEdge(doc, { source: c.source, target: c.target });
    },
    setSelection(nodeIds, edgeIds) {
      batch(() => {
        const want = new Set(nodeIds);
        const touched = new Set<string>();
        for (const [id, eph] of nodeEph) {
          if (eph.selected && !want.has(id)) {
            nodeEph.set(id, { ...eph, selected: false });
            touched.add(id);
          }
        }
        for (const id of want) {
          if (nodes.has(id) && !nodeEph.get(id)?.selected) {
            nodeEph.set(id, { ...nodeEph.get(id), selected: true });
            touched.add(id);
          }
        }
        refreshNodes(touched, false);
        const wantE = new Set(edgeIds.filter((id) => edges.has(id)));
        const touchedE = new Set<string>();
        for (const id of edgeSel) if (!wantE.has(id)) touchedE.add(id);
        for (const id of wantE) if (!edgeSel.has(id)) touchedE.add(id);
        edgeSel.clear();
        wantE.forEach((id) => edgeSel.add(id));
        refreshEdges(touchedE);
      });
    },
    /** Detach from the doc and drop listeners. Idempotent; the store stays readable. */
    destroy() {
      listeners.clear();
      detach();
    },
  };
}
