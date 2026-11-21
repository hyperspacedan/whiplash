import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { getBoardMaps } from "./board";
import { addEdge } from "./edges";
import { createFlowStore } from "./flowStore";
import { addNode, setNodeParent, updateNodeData } from "./nodes";
import { docToTopology } from "./topology";
import { createBoardUndoManager, createGestureController } from "./undo";
import { removeComponentDef, saveComponentDef } from "./componentDefs";
import { customKind } from "../domain/componentDefs";
import type { ComponentDef } from "../domain/componentDefs";
import type { Shape } from "../domain/shapes";

/** A hand-driven animation-frame scheduler: `run()` fires every scheduled callback. */
function manualFrames() {
  const cbs = new Map<number, () => void>();
  let next = 0;
  const cancelled = vi.fn();
  return {
    schedule(cb: () => void) {
      const id = next++;
      cbs.set(id, cb);
      return () => {
        cancelled();
        cbs.delete(id);
      };
    },
    run() {
      const list = [...cbs.values()];
      cbs.clear();
      list.forEach((f) => f());
    },
    get scheduled() {
      return cbs.size;
    },
    cancelled,
  };
}

function setup() {
  const doc = new Y.Doc();
  const frames = manualFrames();
  const store = createFlowStore(doc, { schedule: frames.schedule });
  return { doc, store, frames };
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
    const { doc, store, frames } = setup();
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    store.onNodesChange([{ type: "position", id, position: { x: 5, y: 6 } }]);
    frames.run();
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
    const { doc, store, frames } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const b = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    const prev = store.getSnapshot();
    expect(store.getSnapshot()).toBe(prev);
    store.onNodesChange([{ type: "position", id: a, position: { x: 1, y: 1 } }]);
    frames.run();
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
    getBoardMaps(doc).nodes.set(b, (getBoardMaps(doc).nodes.get(a) as Y.Map<unknown>).clone());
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
    (nodes.get(a) as Y.Map<unknown>).set("parentId", "ghost"); // simulated concurrent merge result
    (nodes.get(b) as Y.Map<unknown>).set("parentId", a); // parent exists but is not a group
    expect(store.getSnapshot().nodes.find((n) => n.id === a)!.parentId).toBeUndefined();
    expect(store.getSnapshot().nodes.find((n) => n.id === b)!.parentId).toBeUndefined();
    (nodes.get(a) as Y.Map<unknown>).set("parentId", g);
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
    const { doc, store, frames } = setup();
    const g = addNode(doc, { kind: "group", position: { x: 0, y: 0 } });
    const c = addNode(doc, { kind: "postgres", position: { x: 1, y: 1 }, parentId: g });
    const d = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    const prev = store.getSnapshot();
    store.onNodesChange([{ type: "position", id: g, position: { x: 9, y: 9 } }]);
    frames.run();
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
    getBoardMaps(doc).nodes.set(b, (getBoardMaps(doc).nodes.get(a) as Y.Map<unknown>).clone());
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
    const { doc, store, frames } = setup();
    const g = addNode(doc, { kind: "group", position: { x: 0, y: 0 } });
    const sv = Y.encodeStateVector(doc);
    store.onNodesChange([
      { type: "dimensions", id: g, resizing: true, setAttributes: true, dimensions: { width: 400, height: 250 } },
    ]);
    frames.run(); // resize previews are coalesced per frame
    let n = store.getSnapshot().nodes[0];
    expect(n.width).toBe(400);
    expect(n.height).toBe(250);
    expect(Y.encodeStateVector(doc)).toEqual(sv); // nothing written to the doc
    // Resize end: caller persists via resizeNode, then React Flow emits resizing:false.
    (getBoardMaps(doc).nodes.get(g) as Y.Map<unknown>).set("size", { w: 410, h: 260 });
    store.onNodesChange([{ type: "dimensions", id: g, resizing: false, dimensions: { width: 410, height: 260 } }]);
    n = store.getSnapshot().nodes[0];
    expect(n.width).toBe(410);
    expect(n.height).toBe(260);
  });
  describe("lazy doc observation", () => {
    // Yjs keeps observer lists on each type's event handlers; reading them is the only
    // direct way to assert "nothing attached".
    const handlerCount = (doc: Y.Doc) => {
      const { nodes, edges, componentDefs } = getBoardMaps(doc);
      const h = (t: unknown) => t as { _dEH: { l: unknown[] }; _eH: { l: unknown[] } };
      return [nodes, edges, componentDefs].reduce((sum, t) => sum + h(t)._dEH.l.length + h(t)._eH.l.length, 0);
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
    const { doc, store, frames } = setup();
    const ids = [0, 1, 2].map((i) => addNode(doc, { kind: "postgres", position: { x: i, y: 0 } }));
    const onUpdate = vi.fn();
    doc.on("update", onUpdate);
    store.onNodesChange(ids.map((id, i) => ({ type: "position" as const, id, position: { x: i + 10, y: 5 }, dragging: true })));
    frames.run();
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

describe("flowStore write coalescing", () => {
  const pos = (doc: Y.Doc, id: string) => docToTopology(doc).nodes.find((n) => n.id === id)!.position;

  it("three position changes for one node in one frame are one doc transaction holding the last position", () => {
    const { doc, store, frames } = setup();
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const onUpdate = vi.fn();
    doc.on("update", onUpdate);
    for (const x of [1, 2, 3]) store.onNodesChange([{ type: "position", id, position: { x, y: x }, dragging: true }]);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(frames.scheduled).toBe(1);
    frames.run();
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(pos(doc, id)).toEqual({ x: 3, y: 3 });
    expect(store.getSnapshot().nodes[0].position).toEqual({ x: 3, y: 3 });
  });

  it("a dragging:false change flushes without waiting for the frame", () => {
    const { doc, store, frames } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const b = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    store.onNodesChange([
      { type: "position", id: a, position: { x: 1, y: 1 }, dragging: true },
      { type: "position", id: b, position: { x: 7, y: 7 }, dragging: true },
    ]);
    store.onNodesChange([{ type: "position", id: a, position: { x: 2, y: 2 }, dragging: false }]);
    expect(pos(doc, a)).toEqual({ x: 2, y: 2 });
    expect(pos(doc, b)).toEqual({ x: 7, y: 7 }); // pending write of another node flushed too
    expect(frames.cancelled).toHaveBeenCalled();
    expect(store.getSnapshot().nodes.find((n) => n.id === a)!.dragging).toBe(false);
  });

  it("a non-position change flushes pending writes first, preserving order", () => {
    const { doc, store } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    store.onNodesChange([{ type: "position", id: a, position: { x: 4, y: 4 }, dragging: true }]);
    store.onNodesChange([{ type: "select", id: a, selected: true }]);
    expect(pos(doc, a)).toEqual({ x: 4, y: 4 });
    store.onNodesChange([{ type: "position", id: a, position: { x: 5, y: 5 }, dragging: true }]);
    store.onNodesChange([{ type: "remove", id: a }]);
    expect(getBoardMaps(doc).nodes.size).toBe(0);
  });

  it("resize ticks coalesce; a resizing:false change flushes", () => {
    const { doc, store, frames } = setup();
    const g = addNode(doc, { kind: "group", position: { x: 0, y: 0 } });
    store.onNodesChange([
      { type: "position", id: g, position: { x: -10, y: 0 } },
      { type: "dimensions", id: g, resizing: true, setAttributes: true, dimensions: { width: 330, height: 200 } },
    ]);
    expect(pos(doc, g)).toEqual({ x: 0, y: 0 });
    expect(store.getSnapshot().nodes[0].width).toBe(320);
    store.onNodesChange([{ type: "dimensions", id: g, resizing: false, dimensions: { width: 330, height: 200 } }]);
    expect(pos(doc, g)).toEqual({ x: -10, y: 0 });
    expect(frames.scheduled).toBe(0);
  });

  it("flush() applies pending writes synchronously", () => {
    const { doc, store, frames } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    store.onNodesChange([{ type: "position", id: a, position: { x: 8, y: 8 }, dragging: true }]);
    store.flush();
    expect(pos(doc, a)).toEqual({ x: 8, y: 8 });
    expect(frames.scheduled).toBe(0);
  });

  it("destroy() with a pending frame flushes, then cancels", () => {
    const { doc, store, frames } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    store.onNodesChange([{ type: "position", id: a, position: { x: 6, y: 6 }, dragging: true }]);
    store.destroy();
    expect(pos(doc, a)).toEqual({ x: 6, y: 6 });
    expect(frames.cancelled).toHaveBeenCalledTimes(1);
    expect(frames.scheduled).toBe(0);
  });

  it("a coalesced drag between begin/endContinuousGesture is one undo step", () => {
    const { doc, store, frames } = setup();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const um = createBoardUndoManager(doc);
    const g = createGestureController(um, store.flush);
    g.beginContinuousGesture();
    for (let i = 1; i <= 3; i++) {
      store.onNodesChange([{ type: "position", id: a, position: { x: i, y: i }, dragging: true }]);
      frames.run();
    }
    store.onNodesChange([{ type: "position", id: a, position: { x: 9, y: 9 }, dragging: true }]);
    g.endContinuousGesture(); // flushes the last tick into the same step
    expect(pos(doc, a)).toEqual({ x: 9, y: 9 });
    um.undo();
    expect(pos(doc, a)).toEqual({ x: 0, y: 0 });
    um.destroy();
  });
});

describe("flowStore custom components", () => {
  const RECT: Shape = { id: "s1", type: "rect", seed: 3, stroke: "ink", width: "thin", x: 5, y: 5, w: 90, h: 90, fill: false };
  type DefInput = Omit<ComponentDef, "id"> & { id?: string };
  const def = (over: Partial<DefInput> = {}): DefInput => ({ name: "Ledger", description: "", actsLike: "database", drawing: [RECT], ...over });
  function saveDef(doc: Y.Doc, input: DefInput): string {
    const r = saveComponentDef(doc, input);
    if (!r.ok) throw new Error(r.error);
    return r.id;
  }
  const byId = (store: ReturnType<typeof createFlowStore>, id: string) => store.getSnapshot().nodes.find((n) => n.id === id)!;

  it("projects name, visual and role for catalog, annotation and custom kinds", () => {
    const { doc, store } = setup();
    const d = saveDef(doc, def({ actsLike: "queue" }));
    const c = addNode(doc, { kind: customKind(d), position: { x: 0, y: 0 } });
    const p = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const n = addNode(doc, { kind: "note", position: { x: 0, y: 0 } });
    expect(byId(store, c).data).toMatchObject({ name: "Ledger", role: "queue", visual: { type: "drawing", shapes: [RECT] } });
    expect(byId(store, c).type).toBe("component");
    expect(byId(store, p).data).toMatchObject({ name: "PostgreSQL", role: "database", visual: { type: "icon" } });
    expect(byId(store, n).data).toMatchObject({ name: "Note", role: null });
  });

  for (const mode of ["subscribed", "detached"] as const) {
    it(`editing a def rebuilds only its instances (${mode})`, () => {
      const { doc, store } = setup();
      if (mode === "subscribed") store.subscribe(() => {});
      const d1 = saveDef(doc, def());
      const d2 = saveDef(doc, def({ name: "Other" }));
      const i1 = addNode(doc, { kind: customKind(d1), position: { x: 0, y: 0 } });
      const i2 = addNode(doc, { kind: customKind(d1), position: { x: 0, y: 0 } });
      const o = addNode(doc, { kind: customKind(d2), position: { x: 0, y: 0 } });
      const p = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
      const prev = new Map(store.getSnapshot().nodes.map((n) => [n.id, n]));

      saveDef(doc, def({ id: d1, name: "Ledger v2", actsLike: "cache", drawing: [] }));
      const next = new Map(store.getSnapshot().nodes.map((n) => [n.id, n]));
      for (const id of [i1, i2]) {
        expect(next.get(id)).not.toBe(prev.get(id));
        expect(next.get(id)!.data).toMatchObject({ name: "Ledger v2", role: "cache", visual: { type: "drawing", shapes: [] } });
      }
      expect(next.get(o)).toBe(prev.get(o));
      expect(next.get(p)).toBe(prev.get(p));
    });

    it(`a node whose def is missing renders as deleted without writing to the doc (${mode})`, () => {
      const { doc, store } = setup();
      if (mode === "subscribed") store.subscribe(() => {});
      const d1 = saveDef(doc, def());
      const i = addNode(doc, { kind: customKind(d1), position: { x: 0, y: 0 } });
      updateNodeData(doc, i, "label", "kept");
      expect(byId(store, i).data.visual.type).toBe("drawing");
      getBoardMaps(doc).componentDefs.delete(d1); // concurrent delete: instance still says custom:d1
      const sv = Y.encodeStateVector(doc);
      const n = byId(store, i);
      expect(n.data).toMatchObject({ kind: customKind(d1), name: "Custom (deleted)", role: "other", label: "kept", visual: { type: "deleted" } });
      expect(n.type).toBe("component");
      expect(Y.encodeStateVector(doc)).toEqual(sv);
    });
  }

  it("the kind index follows node add, remove and kind change", () => {
    const { doc, store } = setup();
    store.subscribe(() => {});
    const d1 = saveDef(doc, def({ name: "One" }));
    const d2 = saveDef(doc, def({ name: "Two" }));
    const moved = addNode(doc, { kind: customKind(d1), position: { x: 0, y: 0 } });
    const gone = addNode(doc, { kind: customKind(d1), position: { x: 0, y: 0 } });
    (getBoardMaps(doc).nodes.get(moved) as Y.Map<unknown>).set("kind", customKind(d2));
    getBoardMaps(doc).nodes.delete(gone);
    expect(byId(store, moved).data.name).toBe("Two");

    const before = byId(store, moved);
    saveDef(doc, def({ id: d1, name: "One v2" }));
    expect(byId(store, moved)).toBe(before); // no longer an instance of d1
    expect(store.getSnapshot().nodes.map((n) => n.id)).toEqual([moved]); // removed node not resurrected

    saveDef(doc, def({ id: d2, name: "Two v2" }));
    expect(byId(store, moved).data.name).toBe("Two v2");
    const late = addNode(doc, { kind: customKind(d1), position: { x: 0, y: 0 } });
    saveDef(doc, def({ id: d1, name: "One v3" }));
    expect(byId(store, late).data.name).toBe("One v3");
  });

  it("removeComponentDef re-renders instances as deleted in one notification", () => {
    const { doc, store } = setup();
    const listener = vi.fn();
    store.subscribe(listener);
    const d1 = saveDef(doc, def());
    const ids = [0, 1].map(() => addNode(doc, { kind: customKind(d1), position: { x: 0, y: 0 } }));
    listener.mockClear();
    removeComponentDef(doc, d1);
    expect(listener).toHaveBeenCalledTimes(1);
    for (const id of ids) expect(byId(store, id).data).toMatchObject({ kind: "customDeleted", visual: { type: "deleted" }, label: "Ledger" });
  });

  it("a def change on a detached store is picked up on the next getSnapshot", () => {
    const { doc, store } = setup();
    const d1 = saveDef(doc, def());
    const i = addNode(doc, { kind: customKind(d1), position: { x: 0, y: 0 } });
    const unsub = store.subscribe(() => {});
    expect(byId(store, i).data.name).toBe("Ledger");
    unsub();
    saveDef(doc, def({ id: d1, name: "While detached" }));
    expect(byId(store, i).data.name).toBe("While detached");
    store.subscribe(() => {});
    saveDef(doc, def({ id: d1, name: "Reattached" }));
    expect(byId(store, i).data.name).toBe("Reattached");
  });
});
