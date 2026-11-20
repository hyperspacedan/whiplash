import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addEdge } from "./edges";
import { addNode, moveNode, removeNodes, updateNodeData } from "./nodes";
import { docToTopology } from "./topology";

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
});
