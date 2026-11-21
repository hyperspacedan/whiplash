import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { parseTopology } from "../domain/topology";
import { addEdge } from "./edges";
import { addNode, resizeNode, setNodeParent, updateNodeData } from "./nodes";
import { docToTopology, loadTopology } from "./topology";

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
});
