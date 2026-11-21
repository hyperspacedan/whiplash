import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addEdge, removeEdges, setEdgeKind, setEdgeLabel } from "./edges";
import { getBoardMaps } from "./board";
import { addNode, removeNodes } from "./nodes";
import { docToTopology } from "./topology";

function setup() {
  const doc = new Y.Doc();
  const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
  const b = addNode(doc, { kind: "redis", position: { x: 0, y: 0 } });
  return { doc, a, b };
}

describe("edges", () => {
  it("rejects duplicates but allows another kind", () => {
    const { doc, a, b } = setup();
    expect(addEdge(doc, { source: a, target: b })).toBeTypeOf("string");
    expect(addEdge(doc, { source: a, target: b })).toBeNull();
    expect(docToTopology(doc).edges).toHaveLength(1);
    expect(addEdge(doc, { source: a, target: b, kind: "replication" })).toBeTypeOf("string");
    expect(docToTopology(doc).edges).toHaveLength(2);
  });

  it("rejects missing endpoints, allows self-loops", () => {
    const { doc, a } = setup();
    expect(addEdge(doc, { source: a, target: "ghost" })).toBeNull();
    expect(addEdge(doc, { source: "ghost", target: a })).toBeNull();
    expect(addEdge(doc, { source: a, target: a })).toBeTypeOf("string");
  });

  it("rejects edges touching note or group nodes", () => {
    const { doc, a } = setup();
    const note = addNode(doc, { kind: "note", position: { x: 0, y: 0 } });
    const group = addNode(doc, { kind: "group", position: { x: 0, y: 0 } });
    expect(addEdge(doc, { source: a, target: note })).toBeNull();
    expect(addEdge(doc, { source: note, target: a })).toBeNull();
    expect(addEdge(doc, { source: a, target: group })).toBeNull();
    expect(addEdge(doc, { source: group, target: a, kind: "replication" })).toBeNull();
    expect(docToTopology(doc).edges).toHaveLength(0);
  });

  it("sets kind and label, removes", () => {
    const { doc, a, b } = setup();
    const id = addEdge(doc, { source: a, target: b })!;
    setEdgeKind(doc, id, "replication");
    setEdgeLabel(doc, id, "async");
    expect(docToTopology(doc).edges[0]).toMatchObject({ kind: "replication", label: "async" });
    removeEdges(doc, [id]);
    expect(docToTopology(doc).edges).toEqual([]);
  });
});

describe("edges with invalid peer records", () => {
  it("setEdgeKind/setEdgeLabel leave an invalid record untouched", () => {
    const { doc } = setup();
    const edges = getBoardMaps(doc).edges;
    const junk = { id: "j", source: "a", target: "b", kind: "laser" };
    edges.set("n", null);
    edges.set("j", junk);
    const sv = Y.encodeStateVector(doc);
    for (const id of ["n", "j"]) {
      setEdgeKind(doc, id, "replication");
      setEdgeLabel(doc, id, "x");
    }
    expect(Y.encodeStateVector(doc)).toEqual(sv);
    expect(edges.get("n")).toBeNull();
    expect(edges.get("j")).toEqual(junk);
  });

  it("removing a node skips null edge records and still removes its real edges", () => {
    const { doc, a, b } = setup();
    const e = addEdge(doc, { source: a, target: b })!;
    getBoardMaps(doc).edges.set("n", null);
    expect(() => removeNodes(doc, [a])).not.toThrow();
    expect(getBoardMaps(doc).edges.has(e)).toBe(false);
    expect(getBoardMaps(doc).nodes.has(a)).toBe(false);
  });

  it("addEdge ignores null records and non-map endpoints", () => {
    const { doc, a, b } = setup();
    getBoardMaps(doc).edges.set("n", null);
    getBoardMaps(doc).nodes.set("x", 5);
    expect(addEdge(doc, { source: a, target: "x" })).toBeNull();
    expect(addEdge(doc, { source: a, target: b })).toBeTypeOf("string");
  });
});
