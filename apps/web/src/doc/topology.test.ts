import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { parseTopology } from "../domain/topology";
import { CUSTOM_DELETED_KIND, customKind } from "../domain/componentDefs";
import type { Shape } from "../domain/shapes";
import { getBoardMaps } from "./board";
import { getDefsMap, removeComponentDef, saveComponentDef } from "./componentDefs";
import { addEdge } from "./edges";
import { addNode, resizeNode, setNodeParent, updateNodeData } from "./nodes";
import { docToTopology, loadTopology } from "./topology";

function sync(a: Y.Doc, b: Y.Doc) {
  const ua = Y.encodeStateAsUpdate(a);
  const ub = Y.encodeStateAsUpdate(b);
  Y.applyUpdate(a, ub);
  Y.applyUpdate(b, ua);
}

const RECT: Shape = { id: "s1", type: "rect", seed: 7, stroke: "blue", width: "bold", x: 0, y: 0, w: 100, h: 100, fill: true };

function saveDef(doc: Y.Doc, name: string, actsLike: "database" | "cache" = "database"): string {
  const r = saveComponentDef(doc, { name, description: `${name} desc`, actsLike, drawing: [RECT] });
  if (!r.ok) throw new Error(r.error);
  return r.id;
}

describe("topology round-trip", () => {
  it("round-trips and strips React Flow internals", () => {
    const doc = new Y.Doc();
    const g = addNode(doc, { kind: "group", position: { x: 5, y: 5 } });
    resizeNode(doc, g, { w: 400, h: 300 });
    const a = addNode(doc, { kind: "postgres", position: { x: 1, y: 2 }, parentId: g });
    const b = addNode(doc, { kind: "redis", position: { x: 300, y: 2 } });
    const n = addNode(doc, { kind: "note", position: { x: 0, y: 0 } });
    updateNodeData(doc, a, "rps", 250);
    updateNodeData(doc, b, "replicas", 3);
    updateNodeData(doc, n, "text", "hello");
    expect(setNodeParent(doc, g, a, { x: 0, y: 0 })).toBe(false);
    expect(setNodeParent(doc, b, g, { x: 5, y: 5 })).toBe(true);
    addEdge(doc, { source: a, target: b });
    expect(addEdge(doc, { source: b, target: a, kind: "replication" })).not.toBeNull();

    const t1 = docToTopology(doc);
    expect(parseTopology(t1).ok).toBe(true);
    const fresh = new Y.Doc();
    loadTopology(fresh, t1);
    expect(docToTopology(fresh)).toEqual(t1);
    expect(JSON.stringify(t1)).not.toMatch(/"(selected|measured|dragging|width|height)"/);
  });

  it("loadTopology replaces existing content", () => {
    const doc = new Y.Doc();
    addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
    loadTopology(doc, { version: 1, nodes: [], edges: [], componentDefs: [] });
    expect(docToTopology(doc).nodes).toEqual([]);
  });

  it("loadTopology replaces existing component definitions", () => {
    const doc = new Y.Doc();
    saveDef(doc, "Old");
    loadTopology(doc, { version: 1, nodes: [], edges: [], componentDefs: [] });
    expect(getDefsMap(doc).size).toBe(0);
    expect(docToTopology(doc).componentDefs).toEqual([]);
  });

  it("round-trips component definitions and instances; defs export sorted by id", () => {
    const doc = new Y.Doc();
    const ids = ["Zeta", "Alpha", "Mid"].map((n) => saveDef(doc, n, "cache"));
    const a = addNode(doc, { kind: customKind(ids[0]), position: { x: 1, y: 1 } });
    addNode(doc, { kind: customKind(ids[1]), position: { x: 2, y: 2 }, label: "alpha-1" });
    addNode(doc, { kind: "redis", position: { x: 3, y: 3 } });

    const t1 = docToTopology(doc);
    expect(parseTopology(t1).ok).toBe(true);
    expect(t1.componentDefs.map((d) => d.id)).toEqual([...ids].sort());
    expect(t1.componentDefs.find((d) => d.id === ids[0])).toEqual({ id: ids[0], name: "Zeta", description: "Zeta desc", actsLike: "cache", drawing: [RECT] });
    expect(t1.nodes.find((n) => n.id === a)!.role).toBe("cache");

    const fresh = new Y.Doc();
    loadTopology(fresh, t1);
    expect(docToTopology(fresh)).toEqual(t1);
  });

  it("exported defs are copies: mutating the export does not touch the doc", () => {
    const doc = new Y.Doc();
    const id = saveDef(doc, "Ledger");
    const t = docToTopology(doc);
    t.componentDefs[0].name = "mutated";
    t.componentDefs[0].drawing.length = 0;
    expect(getDefsMap(doc).get(id)!.name).toBe("Ledger");
    expect(getDefsMap(doc).get(id)!.drawing).toHaveLength(1);
  });

  it("a custom instance whose def is missing exports as customDeleted", () => {
    const doc = new Y.Doc();
    const id = saveDef(doc, "Ledger");
    const n = addNode(doc, { kind: customKind(id), position: { x: 0, y: 0 } });
    getBoardMaps(doc).componentDefs.delete(id); // raw delete: instance kind left dangling
    const t = docToTopology(doc);
    expect(t.nodes[0]).toMatchObject({ id: n, kind: CUSTOM_DELETED_KIND, role: "other", label: "Ledger" });
    expect(parseTopology(t).ok).toBe(true);
  });

  it("concurrent def delete and instance placement: both peers export a valid topology", () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    const d1 = saveDef(a, "Ledger");
    addNode(a, { kind: customKind(d1), position: { x: 0, y: 0 } });
    sync(a, b);

    removeComponentDef(a, d1);
    const placed = addNode(b, { kind: customKind(d1), position: { x: 50, y: 50 }, label: "placed-on-b" });
    sync(a, b);

    for (const doc of [a, b]) {
      const t = docToTopology(doc);
      expect(parseTopology(t).ok).toBe(true);
      expect(t.componentDefs).toEqual([]);
      expect(t.nodes).toHaveLength(2);
      expect(t.nodes.every((n) => n.kind === CUSTOM_DELETED_KIND)).toBe(true);
      expect(t.nodes.find((n) => n.id === placed)).toMatchObject({ label: "placed-on-b", role: "other" });
    }
    expect(docToTopology(a)).toEqual(docToTopology(b));
  });
});
