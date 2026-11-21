import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { CUSTOM_DELETED_KIND, customKind } from "../domain/componentDefs";
import type { Shape } from "../domain/shapes";
import { parseTopology, type Topology } from "../domain/topology";
import { getBoardMaps } from "./board";
import { countInstances, removeComponentDef, saveComponentDef } from "./componentDefs";
import { setEdgeKind, setEdgeLabel } from "./edges";
import { createFlowStore } from "./flowStore";
import { addNode, removeNodes, updateNodeData } from "./nodes";
import { docToTopology, loadTopology } from "./topology";
import { createBoardUndoManager } from "./undo";

/** Exchange full state both ways until every doc has every update. */
function sync(...docs: Y.Doc[]) {
  const updates = docs.map((d) => Y.encodeStateAsUpdate(d));
  for (const d of docs) for (const u of updates) Y.applyUpdate(d, u);
}

function fork(base: Y.Doc): Y.Doc {
  const d = new Y.Doc();
  Y.applyUpdate(d, Y.encodeStateAsUpdate(base));
  return d;
}

const RECT: Shape = { id: "s1", type: "rect", seed: 1, stroke: "ink", width: "thin", x: 10, y: 10, w: 50, h: 40, fill: false };
const node = (id: string, kind: string, over: Partial<Topology["nodes"][number]> = {}): Topology["nodes"][number] => ({
  id,
  kind,
  role: null,
  label: id,
  position: { x: 0, y: 0 },
  parentId: null,
  rps: null,
  capacityRps: null,
  replicas: 1,
  notes: "",
  size: null,
  ...over,
});

function seed(t: Partial<Topology>): Y.Doc {
  const doc = new Y.Doc();
  loadTopology(doc, { version: 1, nodes: [], edges: [], componentDefs: [], ...t });
  return doc;
}

function expectValidExport(doc: Y.Doc): Topology {
  const t = docToTopology(doc);
  const r = parseTopology(t);
  expect(r.ok ? "ok" : r.error).toBe("ok");
  return t;
}

describe("two-doc concurrency", () => {
  it("garbage from a peer: export stays valid and the flow store builds", () => {
    const a = new Y.Doc();
    const b = fork(a);
    const { nodes, componentDefs } = getBoardMaps(b);
    b.transact(() => {
      // Invalid def (pen shape without points) plus an instance of it.
      componentDefs.set("bad", {
        id: "bad",
        name: "Broken",
        description: "",
        actsLike: "cache",
        drawing: [{ id: "p", type: "pen", seed: 1, stroke: "ink", width: "thin" }],
      });
      const inst = new Y.Map<unknown>();
      nodes.set("inst", inst);
      inst.set("kind", customKind("bad"));
      inst.set("position", { x: 1, y: 2 });
      inst.set("parentId", null);
      inst.set("size", null);
      inst.set("data", new Y.Map());
      // Raw node with a garbage position and garbage data.
      const junk = new Y.Map<unknown>();
      nodes.set("junk", junk);
      junk.set("kind", "redis");
      junk.set("position", "abc");
      const data = new Y.Map<unknown>();
      junk.set("data", data);
      data.set("label", "junk");
      data.set("rps", "fast");
    });
    sync(a, b);

    const t = expectValidExport(a);
    expect(t.componentDefs).toEqual([]);
    expect(t.nodes.find((n) => n.id === "inst")).toMatchObject({ kind: CUSTOM_DELETED_KIND, role: "other" });
    expect(t.nodes.find((n) => n.id === "junk")).toMatchObject({ position: { x: 0, y: 0 }, label: "junk", rps: null });

    const store = createFlowStore(a, { schedule: () => () => {} });
    const snap = store.getSnapshot();
    expect(snap.nodes.find((n) => n.id === "inst")!.data.visual).toEqual({ type: "deleted" });
    expect(snap.nodes.find((n) => n.id === "junk")!.position).toEqual({ x: 0, y: 0 });
  });

  it("edge fields are last-writer-wins: the docs agree and exactly one change survives", () => {
    // Phase 1a limitation: an edge is one plain record replaced whole.
    const a = seed({
      nodes: [node("s", "postgres", { role: "database" }), node("t", "redis", { role: "cache" })],
      edges: [{ id: "e", source: "s", target: "t", kind: "traffic" }],
    });
    const b = fork(a);
    setEdgeKind(a, "e", "replication");
    setEdgeLabel(b, "e", "reads");
    sync(a, b);

    expect(docToTopology(a)).toEqual(docToTopology(b));
    const e = docToTopology(a).edges[0];
    const kindWon = e.kind === "replication";
    const labelWon = e.label === "reads";
    expect(kindWon !== labelWon).toBe(true);
  });

  it("different fields of one node both win", () => {
    const a = seed({ nodes: [node("n", "postgres", { role: "database" })] });
    const b = fork(a);
    updateNodeData(a, "n", "label", "primary");
    updateNodeData(b, "n", "rps", 120);
    sync(a, b);

    for (const doc of [a, b]) expect(docToTopology(doc).nodes[0]).toMatchObject({ label: "primary", rps: 120 });
  });

  it("undo stays local: A's undo reverts only A's edit", () => {
    const a = seed({ nodes: [node("n1", "postgres", { role: "database" }), node("n2", "redis", { role: "cache" })] });
    const b = fork(a);
    const undoA = createBoardUndoManager(a);
    const undoB = createBoardUndoManager(b);
    updateNodeData(a, "n1", "label", "A edit");
    updateNodeData(b, "n2", "label", "B edit");
    sync(a, b);

    undoA.undo();
    sync(a, b);
    for (const doc of [a, b]) {
      const t = docToTopology(doc);
      expect(t.nodes.find((n) => n.id === "n1")!.label).toBe("n1");
      expect(t.nodes.find((n) => n.id === "n2")!.label).toBe("B edit");
    }
    undoA.destroy();
    undoB.destroy();
  });

  it("delete vs save of one def: docs agree, export is valid, no instance survives", () => {
    const def = { id: "d1", name: "Ledger", description: "", actsLike: "database" as const, drawing: [RECT] };
    const a = seed({ componentDefs: [def], nodes: [node("i", customKind("d1"), { role: "database" })] });
    const b = fork(a);
    removeComponentDef(a, "d1");
    const saved = saveComponentDef(b, { ...def, name: "Ledger v2" });
    expect(saved).toEqual({ ok: true, id: "d1" });
    sync(a, b);

    expect(docToTopology(a)).toEqual(docToTopology(b));
    expectValidExport(a);
    // Documented limitation: the delete already converted the instances; the save does not restore them.
    for (const doc of [a, b]) expect(countInstances(doc, "d1")).toBe(0);
  });

  it("parent deleted while a peer adds a child into it: the child is freed at its relative position", () => {
    // Known limitation: the freed child jumps to its stored (parent-relative) position.
    // See DECISIONS.md, "Concurrent group delete leaves new children at their relative position" (Task 6).
    const a = seed({ nodes: [node("g", "group", { position: { x: 500, y: 400 }, size: { w: 320, h: 200 } })] });
    const b = fork(a);
    removeNodes(a, ["g"]);
    const child = addNode(b, { kind: "redis", position: { x: 10, y: 20 }, parentId: "g" });
    sync(a, b);

    for (const doc of [a, b]) {
      const t = expectValidExport(doc);
      expect(t.nodes).toHaveLength(1);
      expect(t.nodes[0]).toMatchObject({ id: child, parentId: null, position: { x: 10, y: 20 } });
    }
  });

  it("non-map node entries and a null edge from a peer: canvas, export, deletes and edits keep working", () => {
    const a = seed({
      nodes: [node("s", "postgres", { role: "database" }), node("t", "redis", { role: "cache" }), node("g", "group", { size: { w: 320, h: 200 } })],
      edges: [{ id: "e", source: "s", target: "t", kind: "traffic" }],
    });
    const store = createFlowStore(a, { schedule: () => () => {} });
    store.subscribe(() => {});
    const b = fork(a);
    const { nodes, edges } = getBoardMaps(b);
    b.transact(() => {
      nodes.set("x", 5);
      nodes.set("y", null);
      edges.set("bad", null);
      edges.set("e", null); // a peer clobbers a real edge
    });
    sync(a, b);

    // Canvas and export skip the garbage.
    expect(store.getSnapshot().nodes.map((n) => n.id).sort()).toEqual(["g", "s", "t"]);
    expect(store.getSnapshot().edges).toEqual([]);
    expect(expectValidExport(a).nodes.map((n) => n.id)).toEqual(["g", "s", "t"]);

    // Ops that scan nodes and edges still work.
    expect(updateNodeData(a, "s", "label", "primary")).toEqual({ ok: true });
    expect(updateNodeData(a, "x", "label", "nope")).toMatchObject({ ok: false });
    expect(addNode(a, { kind: "redis", position: { x: 1, y: 1 }, parentId: "g" })).toBeTruthy();
    expect(() => removeNodes(a, ["t", "y"])).not.toThrow();
    removeNodes(a, ["g"]);
    setEdgeKind(a, "bad", "replication"); // invalid record: no-op
    setEdgeLabel(a, "bad", "x");
    expect(getBoardMaps(a).edges.get("bad")).toBeNull();
    expect(countInstances(a, "d1")).toBe(0);
    expect(removeComponentDef(a, "d1")).toBe(0);
    store.onNodesChange([{ type: "remove", id: "s" }]);

    const t = expectValidExport(a);
    expect(t.nodes.map((n) => n.kind)).toEqual(["redis"]);
    expect(store.getSnapshot().nodes.map((n) => n.data.kind)).toEqual(["redis"]);
    store.destroy();
  });

  it("node keys that are not element ids: canvas and export both skip them, and their edges drop", () => {
    const a = seed({ nodes: [node("s", "postgres", { role: "database" })] });
    const store = createFlowStore(a, { schedule: () => () => {} });
    store.subscribe(() => {});
    const b = fork(a);
    const { nodes, edges } = getBoardMaps(b);
    const long = "x".repeat(65);
    b.transact(() => {
      for (const id of ["bad id!", long]) {
        const n = new Y.Map<unknown>();
        nodes.set(id, n);
        n.set("kind", "redis");
        n.set("position", { x: 5, y: 5 });
        n.set("data", new Y.Map());
      }
      // A group under a bad key is not a valid parent either.
      const g = new Y.Map<unknown>();
      nodes.set("bad group", g);
      g.set("kind", "group");
      g.set("size", { w: 100, h: 100 });
      const child = new Y.Map<unknown>();
      nodes.set("child", child);
      child.set("kind", "redis");
      child.set("parentId", "bad group");
      edges.set("e1", { id: "e1", source: "s", target: "bad id!", kind: "traffic" });
      edges.set("e2", { id: "e2", source: long, target: "s", kind: "traffic" });
      // Edge and def keys are already enforced: their records' ids must be element ids equal to the key.
      edges.set("bad edge!", { id: "bad edge!", source: "s", target: "child", kind: "traffic" });
      getBoardMaps(b).componentDefs.set(long, {
        id: long,
        name: "Long",
        description: "",
        actsLike: "cache",
        drawing: [RECT],
      });
    });
    sync(a, b);

    const t = expectValidExport(a);
    expect(t.nodes.map((n) => n.id)).toEqual(["child", "s"]);
    expect(t.nodes.find((n) => n.id === "child")!.parentId).toBeNull();
    expect(t.edges).toEqual([]);
    expect(t.componentDefs).toEqual([]);
    const snap = store.getSnapshot();
    expect(snap.nodes.map((n) => n.id).sort()).toEqual(["child", "s"]);
    expect(snap.nodes.find((n) => n.id === "child")!.parentId).toBeUndefined();
    expect(snap.edges).toEqual([]);
    // A detached store (the full-sync path) agrees.
    expect(createFlowStore(a).getSnapshot().nodes.map((n) => n.id).sort()).toEqual(["child", "s"]);
    store.destroy();
  });

  it("three docs converge after cross edits", () => {
    const a = seed({ nodes: [node("n", "postgres", { role: "database" })] });
    const b = fork(a);
    const c = fork(a);
    updateNodeData(a, "n", "label", "x");
    updateNodeData(b, "n", "replicas", 3);
    updateNodeData(c, "n", "notes", "hot");
    sync(a, b, c);
    const t = expectValidExport(a);
    expect(t.nodes[0]).toMatchObject({ label: "x", replicas: 3, notes: "hot" });
    expect(docToTopology(b)).toEqual(t);
    expect(docToTopology(c)).toEqual(t);
  });
});
