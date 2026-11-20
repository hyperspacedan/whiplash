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

  it("reflects remote-origin changes and destroy() stops notifying", () => {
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
    expect(store.getSnapshot().nodes).toHaveLength(2); // still readable on demand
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
  describe("lazy doc observation", () => {
    // Yjs keeps observer lists on each type's event handlers; reading them is the only
    // direct way to assert "nothing attached".
    const handlerCount = (doc: Y.Doc) => {
      const { nodes, edges } = getBoardMaps(doc);
      const h = (t: unknown) => t as { _dEH: { l: unknown[] }; _eH: { l: unknown[] } };
      return h(nodes)._dEH.l.length + h(nodes)._eH.l.length + h(edges)._dEH.l.length + h(edges)._eH.l.length;
    };

    it("attaches no observers before the first subscribe, yet getSnapshot is correct and stable", () => {
      const doc = new Y.Doc();
      const store = createFlowStore(doc);
      expect(handlerCount(doc)).toBe(0);
      const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
      const s1 = store.getSnapshot();
      expect(s1.nodes.map((n) => n.id)).toEqual([a]);
      expect(store.getSnapshot()).toBe(s1);
      const b = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
      const e = addEdge(doc, { source: a, target: b })!;
      const s2 = store.getSnapshot();
      expect(s2.nodes.map((n) => n.id)).toEqual([a, b]);
      expect(s2.edges.map((x) => x.id)).toEqual([e]);
      expect(s2.nodes[0]).toBe(s1.nodes[0]); // unchanged node keeps identity
      getBoardMaps(doc).nodes.delete(b); // deletes don't bump the state vector
      expect(store.getSnapshot().nodes.map((n) => n.id)).toEqual([a]);
      expect(store.getSnapshot().edges).toEqual([]);
      expect(handlerCount(doc)).toBe(0);
    });

    it("detaches after the last unsubscribe and re-subscribes correctly", () => {
      const doc = new Y.Doc();
      const store = createFlowStore(doc);
      const l1 = vi.fn();
      const l2 = vi.fn();
      const u1 = store.subscribe(l1);
      const u2 = store.subscribe(l2);
      expect(handlerCount(doc)).toBeGreaterThan(0);
      addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
      expect(l1).toHaveBeenCalledTimes(1);
      u1();
      u1(); // idempotent
      expect(handlerCount(doc)).toBeGreaterThan(0);
      u2();
      expect(handlerCount(doc)).toBe(0);

      const before = store.getSnapshot();
      const c = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
      expect(l2).toHaveBeenCalledTimes(1);
      const l3 = vi.fn();
      store.subscribe(l3);
      const after = store.getSnapshot();
      expect(after.nodes.map((n) => n.id)).toContain(c);
      expect(after.nodes[0]).toBe(before.nodes[0]);
      addNode(doc, { kind: "note", position: { x: 0, y: 0 } });
      expect(l3).toHaveBeenCalledTimes(1);
      expect(store.getSnapshot().nodes).toHaveLength(3);
    });

    it("destroy() detaches and is idempotent", () => {
      const doc = new Y.Doc();
      const store = createFlowStore(doc);
      const l = vi.fn();
      store.subscribe(l);
      store.destroy();
      store.destroy();
      expect(handlerCount(doc)).toBe(0);
      addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
      expect(l).not.toHaveBeenCalled();
      expect(store.getSnapshot().nodes).toHaveLength(1);
    });
  });
});

describe("flowStore hardening", () => {
  it("a multi-node drag tick is a single Yjs update", () => {
    const { doc, store } = setup();
    const ids = [0, 1, 2].map((i) => addNode(doc, { kind: "postgres", position: { x: i, y: 0 } }));
    const onUpdate = vi.fn();
    doc.on("update", onUpdate);
    store.onNodesChange(ids.map((id, i) => ({ type: "position" as const, id, position: { x: i + 10, y: 5 }, dragging: true })));
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(docToTopology(doc).nodes.every((n) => n.position.y === 5)).toBe(true);
  });

  it("skips edges whose endpoint is a note or group (raw doc injection)", () => {
    const { doc, store } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const b = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    const note = addNode(doc, { kind: "note", position: { x: 0, y: 0 } });
    const { edges } = getBoardMaps(doc);
    edges.set("bad", { id: "bad", source: a, target: note, kind: "traffic" });
    edges.set("ok", { id: "ok", source: a, target: b, kind: "traffic" });
    expect(store.getSnapshot().edges.map((e) => e.id)).toEqual(["ok"]);
    const unsub = store.subscribe(() => {});
    edges.set("bad2", { id: "bad2", source: note, target: b, kind: "replication" });
    expect(store.getSnapshot().edges.map((e) => e.id)).toEqual(["ok"]);
    unsub();
  });
});
