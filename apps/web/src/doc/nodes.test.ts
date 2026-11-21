import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addEdge } from "./edges";
import { addNode, moveNode, removeNodes, resizeNode, setNodeParent, updateNodeData } from "./nodes";
import { IMPORT_ORIGIN, LOCAL_ORIGIN } from "./origins";
import { parseTopology } from "../domain/topology";
import { docToTopology, loadTopology } from "./topology";
import { saveComponentDef } from "./componentDefs";
import { customKind } from "../domain/componentDefs";

function sync(a: Y.Doc, b: Y.Doc) {
  const ua = Y.encodeStateAsUpdate(a);
  const ub = Y.encodeStateAsUpdate(b);
  Y.applyUpdate(a, ub);
  Y.applyUpdate(b, ua);
}

describe("nodes", () => {
  it("addNode applies catalog defaults", () => {
    const doc = new Y.Doc();
    addNode(doc, { kind: "postgres", position: { x: 10, y: 20 } });
    const n = docToTopology(doc).nodes[0];
    expect(n.label).toBe("PostgreSQL");
    expect(n.replicas).toBe(1);
    expect(n.rps).toBeNull();
    expect(n.role).toBe("database");
    expect(n.position).toEqual({ x: 10, y: 20 });
  });

  it("addNode throws on unknown kind", () => {
    expect(() => addNode(new Y.Doc(), { kind: "nope", position: { x: 0, y: 0 } })).toThrow();
  });

  it("addNode accepts a custom kind: label defaults to the def name, role is its actsLike", () => {
    const doc = new Y.Doc();
    const r = saveComponentDef(doc, { name: "Ledger", description: "", actsLike: "queue", drawing: [] });
    if (!r.ok) throw new Error(r.error);
    addNode(doc, { kind: customKind(r.id), position: { x: 0, y: 0 } });
    const t = docToTopology(doc);
    expect(t.nodes[0]).toMatchObject({ kind: customKind(r.id), label: "Ledger", role: "queue" });
    expect(parseTopology(t).ok).toBe(true);
  });

  it("addNode throws on a custom kind whose def is missing", () => {
    expect(() => addNode(new Y.Doc(), { kind: "custom:missing", position: { x: 0, y: 0 } })).toThrow(/custom:missing/);
  });

  it("merges concurrent edits to different fields", () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    const id = addNode(a, { kind: "postgres", position: { x: 0, y: 0 } });
    sync(a, b);
    moveNode(a, id, { x: 99, y: 0 });
    updateNodeData(b, id, "label", "orders-db");
    sync(a, b);
    for (const d of [a, b]) {
      const n = docToTopology(d).nodes[0];
      expect(n.position).toEqual({ x: 99, y: 0 });
      expect(n.label).toBe("orders-db");
    }
  });

  it("validates data fields", () => {
    const doc = new Y.Doc();
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    expect(updateNodeData(doc, id, "replicas", 0).ok).toBe(false);
    expect(updateNodeData(doc, id, "replicas", 1.5).ok).toBe(false);
    expect(updateNodeData(doc, id, "rps", -5).ok).toBe(false);
    expect(docToTopology(doc).nodes[0].replicas).toBe(1);
    expect(docToTopology(doc).nodes[0].rps).toBeNull();
    expect(updateNodeData(doc, id, "rps", 100)).toEqual({ ok: true });
    expect(updateNodeData(doc, id, "rps", null)).toEqual({ ok: true });
  });

  it("removeNodes removes connected edges", () => {
    const doc = new Y.Doc();
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const b = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    const c = addNode(doc, { kind: "worker", position: { x: 0, y: 0 } });
    addEdge(doc, { source: a, target: b });
    addEdge(doc, { source: c, target: a });
    removeNodes(doc, [a]);
    const t = docToTopology(doc);
    expect(t.nodes.map((n) => n.id).sort()).toEqual([b, c].sort());
    expect(t.edges).toEqual([]);
  });

  it("removing a group frees children at absolute positions", () => {
    const doc = new Y.Doc();
    const g = addNode(doc, { kind: "group", position: { x: 100, y: 50 } });
    const child = addNode(doc, { kind: "redis", position: { x: 10, y: 10 }, parentId: g });
    removeNodes(doc, [g]);
    const t = docToTopology(doc);
    expect(t.nodes).toHaveLength(1);
    expect(t.nodes[0].id).toBe(child);
    expect(t.nodes[0].parentId).toBeNull();
    expect(t.nodes[0].position).toEqual({ x: 110, y: 60 });
  });

  it("addNode defaults for note and group", () => {
    const doc = new Y.Doc();
    addNode(doc, { kind: "note", position: { x: 0, y: 0 } });
    addNode(doc, { kind: "group", position: { x: 0, y: 0 } });
    const ns = docToTopology(doc).nodes;
    const note = ns.find((n) => n.kind === "note")!;
    const group = ns.find((n) => n.kind === "group")!;
    expect(note.label).toBe("Note");
    expect(note.text).toBe("");
    expect(group.label).toBe("Group");
    expect(group.size).toEqual({ w: 320, h: 200 });
  });

  it("addNode validates parentId and finite numbers", () => {
    const doc = new Y.Doc();
    const g = addNode(doc, { kind: "group", position: { x: 0, y: 0 } });
    const r = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    expect(() => addNode(doc, { kind: "redis", position: { x: 0, y: 0 }, parentId: "ghost" })).toThrow();
    expect(() => addNode(doc, { kind: "redis", position: { x: 0, y: 0 }, parentId: r })).toThrow();
    expect(() => addNode(doc, { kind: "group", position: { x: 0, y: 0 }, parentId: g })).toThrow();
    expect(() => addNode(doc, { kind: "redis", position: { x: NaN, y: 0 } })).toThrow();
    expect(() => addNode(doc, { kind: "group", position: { x: 0, y: 0 }, size: { w: Infinity, h: 1 } })).toThrow();
  });

  it("setNodeParent rejects bad parents", () => {
    const doc = new Y.Doc();
    const g = addNode(doc, { kind: "group", position: { x: 0, y: 0 } });
    const r = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    const w = addNode(doc, { kind: "worker", position: { x: 0, y: 0 } });
    expect(setNodeParent(doc, r, w, { x: 1, y: 1 })).toBe(false);
    expect(setNodeParent(doc, r, "ghost", { x: 1, y: 1 })).toBe(false);
    expect(setNodeParent(doc, r, g, { x: NaN, y: 1 })).toBe(false);
    expect(setNodeParent(doc, r, g, { x: 1, y: 1 })).toBe(true);
  });

  it("updateNodeData rejects unknown field, undefined, and text on non-notes", () => {
    const doc = new Y.Doc();
    const r = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    const n = addNode(doc, { kind: "note", position: { x: 0, y: 0 } });
    // @ts-expect-error unknown field
    expect(updateNodeData(doc, r, "bogus", 1).ok).toBe(false);
    expect(updateNodeData(doc, r, "label", undefined).ok).toBe(false);
    expect(updateNodeData(doc, r, "text", "x").ok).toBe(false);
    expect(updateNodeData(doc, n, "text", "x").ok).toBe(true);
  });

  it("moveNode/resizeNode ignore non-finite numbers", () => {
    const doc = new Y.Doc();
    const g = addNode(doc, { kind: "group", position: { x: 1, y: 2 } });
    moveNode(doc, g, { x: NaN, y: 0 });
    resizeNode(doc, g, { w: Infinity, h: 5 });
    const n = docToTopology(doc).nodes[0];
    expect(n.position).toEqual({ x: 1, y: 2 });
    expect(n.size).toEqual({ w: 320, h: 200 });
  });

  it("transaction origins", () => {
    const doc = new Y.Doc();
    const origins: unknown[] = [];
    doc.on("afterTransaction", (tr: Y.Transaction) => origins.push(tr.origin));
    const id = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    moveNode(doc, id, { x: 1, y: 1 });
    expect(origins).toEqual([LOCAL_ORIGIN, LOCAL_ORIGIN]);
    origins.length = 0;
    loadTopology(doc, { version: 1, nodes: [], edges: [], componentDefs: [] });
    expect(origins).toEqual([IMPORT_ORIGIN]);
  });

  it("concurrent remove vs addEdge yields valid topology", () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    const n = addNode(a, { kind: "postgres", position: { x: 0, y: 0 } });
    const m = addNode(a, { kind: "redis", position: { x: 0, y: 0 } });
    sync(a, b);
    removeNodes(a, [n]);
    addEdge(b, { source: n, target: m });
    sync(a, b);
    for (const d of [a, b]) {
      const t = docToTopology(d);
      expect(parseTopology(t).ok).toBe(true);
      expect(t.edges).toEqual([]);
    }
  });

  it("concurrent group removal vs reparent yields valid topology", () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    const g = addNode(a, { kind: "group", position: { x: 0, y: 0 } });
    const c = addNode(a, { kind: "redis", position: { x: 5, y: 5 } });
    sync(a, b);
    removeNodes(a, [g]);
    setNodeParent(b, c, g, { x: 7, y: 7 });
    sync(a, b);
    for (const d of [a, b]) {
      const t = docToTopology(d);
      expect(parseTopology(t).ok).toBe(true);
      expect(t.nodes.find((x) => x.id === c)!.parentId).toBeNull();
    }
  });
});
