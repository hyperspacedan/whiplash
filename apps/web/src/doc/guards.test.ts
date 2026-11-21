import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { Shape } from "../domain/shapes";
import { getBoardMaps } from "./board";
import { readDef, readEdge, readNodeData, readNodeFields, readNodeId, readNodeMap, validDefs } from "./guards";

const RECT: Shape = { id: "s1", type: "rect", seed: 1, stroke: "ink", width: "thin", x: 10, y: 10, w: 50, h: 40, fill: false };
const goodDef = () => ({ id: "d1", name: "Ledger", description: "", actsLike: "database", drawing: [RECT] });

/** A node map integrated into a doc, with raw (possibly invalid) field values. */
function rawNode(fields: Record<string, unknown>): Y.Map<unknown> {
  const doc = new Y.Doc();
  const node = new Y.Map<unknown>();
  getBoardMaps(doc).nodes.set("n", node);
  for (const [k, v] of Object.entries(fields)) node.set(k, v);
  return node;
}

describe("readDef", () => {
  it("accepts a valid def", () => {
    expect(readDef(goodDef())).toEqual(goodDef());
  });

  it("rejects a def whose pen shape has no points, memoised by identity", () => {
    const bad = { ...goodDef(), drawing: [{ id: "p", type: "pen", seed: 1, stroke: "ink", width: "thin" }] };
    const first = readDef(bad);
    expect(first).toBeNull();
    expect(readDef(bad)).toBe(first);
  });

  it("returns the same parsed object for the same input object", () => {
    const def = goodDef();
    expect(readDef(def)).toBe(readDef(def));
  });

  it("rejects non-objects", () => {
    for (const v of [null, undefined, 7, "x", []]) expect(readDef(v)).toBeNull();
  });
});

describe("validDefs", () => {
  it("hides invalid defs and defs stored under another id", () => {
    const doc = new Y.Doc();
    const map = getBoardMaps(doc).componentDefs;
    map.set("d1", goodDef());
    map.set("bad", { id: "bad", name: "" });
    map.set("other", goodDef()); // stored id 'd1' does not match key 'other'
    const defs = validDefs(map);
    expect(defs.get("d1")?.name).toBe("Ledger");
    expect(defs.get("bad")).toBeUndefined();
    expect(defs.get("other")).toBeUndefined();
    expect(defs.get("missing")).toBeUndefined();
  });
});

describe("readNodeFields", () => {
  it("falls back for a non-finite or missing position", () => {
    expect(readNodeFields(rawNode({ kind: "redis", position: "abc" })).position).toEqual({ x: 0, y: 0 });
    expect(readNodeFields(rawNode({ kind: "redis", position: { x: NaN, y: 1 } })).position).toEqual({ x: 0, y: 0 });
    expect(readNodeFields(rawNode({ kind: "redis" })).position).toEqual({ x: 0, y: 0 });
    expect(readNodeFields(rawNode({ kind: "redis", position: { x: 3, y: 4 } })).position).toEqual({ x: 3, y: 4 });
  });

  it("turns a non-string kind into customDeleted", () => {
    expect(readNodeFields(rawNode({ kind: 7 })).kind).toBe("customDeleted");
    expect(readNodeFields(rawNode({ kind: "redis" })).kind).toBe("redis");
  });

  it("uses size only when both values are finite and positive", () => {
    expect(readNodeFields(rawNode({ kind: "group", size: { w: -1, h: 5 } })).size).toBeNull();
    expect(readNodeFields(rawNode({ kind: "group", size: { w: Infinity, h: 5 } })).size).toBeNull();
    expect(readNodeFields(rawNode({ kind: "group", size: "big" })).size).toBeNull();
    expect(readNodeFields(rawNode({ kind: "group", size: { w: 10, h: 5 } })).size).toEqual({ w: 10, h: 5 });
  });

  it("turns a non-string or missing parent into null", () => {
    expect(readNodeFields(rawNode({ kind: "redis", parentId: 5 })).parentId).toBeNull();
    expect(readNodeFields(rawNode({ kind: "redis" })).parentId).toBeNull();
    expect(readNodeFields(rawNode({ kind: "redis", parentId: "g" })).parentId).toBe("g");
  });
});

describe("readNodeData", () => {
  it("drops invalid fields and keeps valid ones", () => {
    const d = readNodeData({ label: "api", rps: "fast", replicas: 3, notes: 9 });
    expect(d).toEqual({ label: "api", rps: null, capacityRps: null, replicas: 3, notes: "" });
  });

  it("reads a Y.Map and tolerates a missing or non-object value", () => {
    const node = rawNode({ kind: "note" });
    const data = new Y.Map<unknown>();
    node.set("data", data);
    data.set("label", "n");
    data.set("text", "hello");
    expect(readNodeData(node.get("data"))).toMatchObject({ label: "n", text: "hello" });
    expect(readNodeData(undefined)).toEqual({ label: "", rps: null, capacityRps: null, replicas: 1, notes: "" });
    expect(readNodeData("garbage")).toEqual({ label: "", rps: null, capacityRps: null, replicas: 1, notes: "" });
  });
});

describe("readNodeId", () => {
  it("accepts element ids and rejects any other key", () => {
    expect(readNodeId("n_1-A")).toBe("n_1-A");
    expect(readNodeId("x".repeat(64))).toBe("x".repeat(64));
    expect(readNodeId("x".repeat(65))).toBeNull();
    expect(readNodeId("bad id!")).toBeNull();
    expect(readNodeId("")).toBeNull();
  });
});

describe("readNodeMap", () => {
  it("passes Y.Maps and rejects anything else", () => {
    const m = new Y.Map<unknown>();
    expect(readNodeMap(m)).toBe(m);
    for (const v of [5, null, undefined, "n", { kind: "redis" }, new Y.Array()]) expect(readNodeMap(v)).toBeNull();
  });
});

describe("readEdge", () => {
  it("accepts a valid record and rejects garbage", () => {
    const e = { id: "e1", source: "a", target: "b", kind: "traffic" };
    expect(readEdge(e)).toEqual(e);
    expect(readEdge({ ...e, kind: "laser" })).toBeNull();
    expect(readEdge({ ...e, label: 4 })).toBeNull();
    expect(readEdge(null)).toBeNull();
  });
});
