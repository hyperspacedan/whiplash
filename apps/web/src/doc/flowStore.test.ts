import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { getBoardMaps } from "./board";
import { addEdge } from "./edges";
import { createFlowStore } from "./flowStore";
import { addNode, setNodeParent, updateNodeData } from "./nodes";
import { docToTopology } from "./topology";

function setup() {
  const doc = new Y.Doc();
  const store = createFlowStore(doc);
  return { doc, store };
}

describe("flowStore", () => {
  it("projects nodes with type and role", () => {
    const { doc, store } = setup();
    addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    addNode(doc, { kind: "note", position: { x: 0, y: 0 } });
    const [a, b] = store.getSnapshot().nodes;
    expect(a.type).toBe("component");
    expect(a.data.role).toBe("database");
    expect(b.type).toBe("note");
    expect(b.data.role).toBeNull();
  });

  it("routes position into the doc", () => {
    const { doc, store } = setup();
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    store.onNodesChange([{ type: "position", id, position: { x: 5, y: 6 } }]);
    expect(docToTopology(doc).nodes[0].position).toEqual({ x: 5, y: 6 });
    expect(store.getSnapshot().nodes[0].position).toEqual({ x: 5, y: 6 });
  });

  it("keeps dimensions/select/dragging out of the doc", () => {
    const { doc, store } = setup();
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const sv = Y.encodeStateVector(doc);
    const listener = vi.fn();
    store.subscribe(listener);
    store.onNodesChange([{ type: "dimensions", id, dimensions: { width: 100, height: 40 } }]);
    store.onNodesChange([{ type: "select", id, selected: true }]);
    store.onNodesChange([{ type: "position", id, dragging: true }]);
    expect(Y.encodeStateVector(doc)).toEqual(sv);
    expect(listener).toHaveBeenCalledTimes(3);
    const n = store.getSnapshot().nodes[0];
    expect(n.measured).toEqual({ width: 100, height: 40 });
    expect(n.selected).toBe(true);
    expect(n.dragging).toBe(true);
  });

  it("preserves identity of untouched nodes and snapshot between changes", () => {
    const { doc, store } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const b = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    const prev = store.getSnapshot();
    expect(store.getSnapshot()).toBe(prev);
    store.onNodesChange([{ type: "position", id: a, position: { x: 1, y: 1 } }]);
    const next = store.getSnapshot();
    expect(next).not.toBe(prev);
    expect(next.nodes.find((n) => n.id === b)).toBe(prev.nodes.find((n) => n.id === b));
    expect(next.nodes.find((n) => n.id === a)).not.toBe(prev.nodes.find((n) => n.id === a));
    store.onNodesChange([{ type: "select", id: a, selected: true }]);
    const sel = store.getSnapshot();
    expect(sel.nodes.find((n) => n.id === b)).toBe(prev.nodes.find((n) => n.id === b));
  });

  it("onConnect adds a traffic edge; edge remove deletes it", () => {
    const { doc, store } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const b = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    store.onConnect({ source: a, target: b, sourceHandle: null, targetHandle: null });
    const edges = store.getSnapshot().edges;
    expect(edges).toHaveLength(1);
    expect(edges[0].type).toBe("traffic");
    store.onEdgesChange([{ type: "remove", id: edges[0].id }]);
    expect(docToTopology(doc).edges).toHaveLength(0);
    expect(store.getSnapshot().edges).toHaveLength(0);
  });

  it("node remove goes to the doc", () => {
    const { doc, store } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    store.onNodesChange([{ type: "remove", id: a }]);
    expect(getBoardMaps(doc).nodes.size).toBe(0);
    expect(store.getSnapshot().nodes).toHaveLength(0);
  });

  it("ignores add/replace changes", () => {
    const { doc, store } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const item = store.getSnapshot().nodes[0];
    store.onNodesChange([
      { type: "add", item, index: 0 },
      { type: "replace", id: a, item },
    ]);
    expect(getBoardMaps(doc).nodes.size).toBe(1);
  });

  it("setSelection replaces selection and prunes deleted ids", () => {
    const { doc, store } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const b = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    const e = addEdge(doc, { source: a, target: b })!;
    store.setSelection([a], [e]);
    let s = store.getSnapshot();
    expect(s.nodes.find((n) => n.id === a)!.selected).toBe(true);
    expect(s.edges[0].selected).toBe(true);
    store.setSelection([b], []);
    s = store.getSnapshot();
    expect(s.nodes.find((n) => n.id === a)!.selected).toBeFalsy();
    expect(s.nodes.find((n) => n.id === b)!.selected).toBe(true);
    expect(s.edges[0].selected).toBeFalsy();
    store.onNodesChange([{ type: "remove", id: b }]);
    // re-adding a node with a reused id must not resurrect stale selection
    getBoardMaps(doc).nodes.set(b, getBoardMaps(doc).nodes.get(a)!.clone());
    expect(store.getSnapshot().nodes.find((n) => n.id === b)!.selected).toBeFalsy();
  });

  it("groups come first, carry size and zIndex -1, children have parentId", () => {
    const { doc, store } = setup();
    const c = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const g = addNode(doc, { kind: "group", position: { x: 0, y: 0 } });
    expect(store.getSnapshot().nodes[0].id).toBe(g);
    setNodeParent(doc, c, g, { x: 1, y: 1 });
    const s = store.getSnapshot();
    expect(s.nodes[0].id).toBe(g);
    expect(s.nodes[0].type).toBe("group");
    expect(s.nodes[0].zIndex).toBe(-1);
    expect(s.nodes[0].width).toBe(320);
    expect(s.nodes[0].height).toBe(200);
    expect(s.nodes.find((n) => n.id === c)!.parentId).toBe(g);
  });

  it("treats dangling or non-group parents as no parent; skips dangling edges", () => {
    const doc = new Y.Doc();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const b = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    const g = addNode(doc, { kind: "group", position: { x: 0, y: 0 } });
    const { nodes, edges } = getBoardMaps(doc);
    const store = createFlowStore(doc);
    nodes.get(a)!.set("parentId", "ghost"); // simulated concurrent merge result
    nodes.get(b)!.set("parentId", a); // parent exists but is not a group
    expect(store.getSnapshot().nodes.find((n) => n.id === a)!.parentId).toBeUndefined();
    expect(store.getSnapshot().nodes.find((n) => n.id === b)!.parentId).toBeUndefined();
    nodes.get(a)!.set("parentId", g);
    expect(store.getSnapshot().nodes.find((n) => n.id === a)!.parentId).toBe(g);
    nodes.delete(g); // parent deleted by a peer; child must be rebuilt
    expect(store.getSnapshot().nodes.find((n) => n.id === a)!.parentId).toBeUndefined();
    edges.set("e1", { id: "e1", source: a, target: "ghost", kind: "traffic" });
    expect(store.getSnapshot().edges).toHaveLength(0);
    nodes.delete(b);
    edges.set("e2", { id: "e2", source: a, target: b, kind: "traffic" });
    expect(store.getSnapshot().edges).toHaveLength(0);
  });

  it("reflects remote-origin changes and destroy() unobserves", () => {
    const { doc, store } = setup();
    const other = new Y.Doc();
    addNode(other, { kind: "postgres", position: { x: 0, y: 0 } });
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other), "remote");
    expect(store.getSnapshot().nodes).toHaveLength(1);
    const listener = vi.fn();
    store.subscribe(listener);
    store.destroy();
    addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    expect(listener).not.toHaveBeenCalled();
    expect(store.getSnapshot().nodes).toHaveLength(1);
  });

  it("moving a group keeps children identity; data edit rebuilds only that node", () => {
    const { doc, store } = setup();
    const g = addNode(doc, { kind: "group", position: { x: 0, y: 0 } });
    const c = addNode(doc, { kind: "postgres", position: { x: 1, y: 1 }, parentId: g });
    const d = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    const prev = store.getSnapshot();
    store.onNodesChange([{ type: "position", id: g, position: { x: 9, y: 9 } }]);
    const next = store.getSnapshot();
    expect(next.nodes.find((n) => n.id === c)).toBe(prev.nodes.find((n) => n.id === c));
    updateNodeData(doc, d, "label", "Hello");
    const after = store.getSnapshot();
    expect(after.nodes.find((n) => n.id === d)!.data.label).toBe("Hello");
    expect(after.nodes.find((n) => n.id === c)).toBe(next.nodes.find((n) => n.id === c));
    expect(after.nodes.find((n) => n.id === g)).toBe(next.nodes.find((n) => n.id === g));
  });

  it("ignores undefined or unchanged dimensions", () => {
    const { doc, store } = setup();
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    store.onNodesChange([{ type: "dimensions", id, dimensions: { width: 10, height: 20 } }]);
    const listener = vi.fn();
    store.subscribe(listener);
    const prev = store.getSnapshot();
    store.onNodesChange([{ type: "dimensions", id, dimensions: { width: 10, height: 20 } }]);
    store.onNodesChange([{ type: "dimensions", id, resizing: true }]);
    expect(listener).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toBe(prev);
  });

  it("prunes edge selection when an endpoint is dangling", () => {
    const { doc, store } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const b = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    const e = addEdge(doc, { source: a, target: b })!;
    store.setSelection([], [e]);
    getBoardMaps(doc).nodes.delete(b); // peer deleted endpoint, edge left behind
    expect(store.getSnapshot().edges).toHaveLength(0);
    getBoardMaps(doc).nodes.set(b, getBoardMaps(doc).nodes.get(a)!.clone());
    expect(store.getSnapshot().edges[0].selected).toBeFalsy();
  });

  it("notifies subscribers on remote updates", () => {
    const { doc, store } = setup();
    const other = new Y.Doc();
    addNode(other, { kind: "postgres", position: { x: 0, y: 0 } });
    const listener = vi.fn();
    store.subscribe(listener);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other), "remote");
    expect(listener).toHaveBeenCalled();
  });
  it("live resize previews width/height ephemerally; resize end clears the override", () => {
    const { doc, store } = setup();
    const g = addNode(doc, { kind: "group", position: { x: 0, y: 0 } });
    const sv = Y.encodeStateVector(doc);
    store.onNodesChange([
      { type: "dimensions", id: g, resizing: true, setAttributes: true, dimensions: { width: 400, height: 250 } },
    ]);
    let n = store.getSnapshot().nodes[0];
    expect(n.width).toBe(400);
    expect(n.height).toBe(250);
    expect(Y.encodeStateVector(doc)).toEqual(sv); // nothing written to the doc
    // Resize end: caller persists via resizeNode, then React Flow emits resizing:false.
    getBoardMaps(doc).nodes.get(g)!.set("size", { w: 410, h: 260 });
    store.onNodesChange([{ type: "dimensions", id: g, resizing: false, dimensions: { width: 410, height: 260 } }]);
    n = store.getSnapshot().nodes[0];
    expect(n.width).toBe(410);
    expect(n.height).toBe(260);
  });
});
