import { describe, expect, it } from "vitest";
import { parseTopology } from "./topology";

const node = (over: Record<string, unknown> = {}) => ({
  id: "n1",
  kind: "postgres",
  role: "database",
  label: "orders-db",
  position: { x: 0, y: 0 },
  parentId: null,
  rps: 800,
  capacityRps: 1000,
  replicas: 1,
  notes: "",
  ...over,
});
const topo = (over: Record<string, unknown> = {}) => ({
  version: 1,
  nodes: [node(), node({ id: "n2", kind: "apiGateway", role: "gateway", label: "gw" })],
  edges: [{ id: "e1", source: "n2", target: "n1", kind: "traffic" }],
  ...over,
});

describe("parseTopology", () => {
  it("parses the spec example", () => {
    expect(parseTopology(topo()).ok).toBe(true);
  });
  it("accepts note and group kinds with null role", () => {
    const r = parseTopology(
      topo({
        nodes: [
          node({ id: "a", kind: "note", role: null, text: "hi" }),
          node({ id: "g", kind: "group", role: null, size: { w: 300, h: 200 } }),
        ],
        edges: [],
      }),
    );
    expect(r.ok).toBe(true);
  });
  it("rejects version 2", () => {
    expect(parseTopology(topo({ version: 2 })).ok).toBe(false);
  });
  it("rejects duplicate node ids", () => {
    expect(parseTopology(topo({ nodes: [node(), node()], edges: [] })).ok).toBe(false);
  });
  it("rejects dangling edges with a path-prefixed error", () => {
    const r = parseTopology(
      topo({ edges: [{ id: "e1", source: "n1", target: "n9", kind: "traffic" }] }),
    );
    expect(r).toEqual({ ok: false, error: "edges.0.target: references missing node 'n9'" });
    const s = parseTopology(
      topo({ edges: [{ id: "e1", source: "n9", target: "n1", kind: "traffic" }] }),
    );
    expect(s.ok).toBe(false);
  });
  it("rejects edges whose endpoint is a note or group", () => {
    const nodes = [
      node(),
      node({ id: "a", kind: "note", role: null, text: "hi" }),
      node({ id: "g", kind: "group", role: null, size: { w: 300, h: 200 } }),
    ];
    expect(parseTopology(topo({ nodes, edges: [{ id: "e1", source: "n1", target: "a", kind: "traffic" }] }))).toEqual({
      ok: false,
      error: "edges.0.target: notes and groups cannot be connected",
    });
    const r = parseTopology(topo({ nodes, edges: [{ id: "e1", source: "g", target: "n1", kind: "traffic" }] }));
    expect(r).toEqual({ ok: false, error: "edges.0.source: notes and groups cannot be connected" });
  });
  it("rejects unknown kind", () => {
    expect(parseTopology(topo({ nodes: [node({ kind: "bogus" })], edges: [] })).ok).toBe(false);
  });
  it("rejects a role that does not match the catalog", () => {
    expect(parseTopology(topo({ nodes: [node({ role: "cache" })], edges: [] })).ok).toBe(false);
  });
  it("rejects bad replicas and rps", () => {
    for (const over of [{ replicas: 0 }, { replicas: 1.5 }, { rps: -1 }]) {
      expect(parseTopology(topo({ nodes: [node(over)], edges: [] })).ok).toBe(false);
    }
  });
  it("accepts rps null", () => {
    expect(parseTopology(topo({ nodes: [node({ rps: null })], edges: [] })).ok).toBe(true);
  });
  it("rejects non-object input with an error", () => {
    for (const bad of ["{", null, 3]) {
      const r = parseTopology(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.startsWith("(root)")).toBe(true);
    }
  });
  const group = (over: Record<string, unknown> = {}) =>
    node({ id: "g", kind: "group", role: null, ...over });
  const errOf = (nodes: unknown[]) => {
    const r = parseTopology(topo({ nodes, edges: [] }));
    return r.ok ? null : r.error;
  };
  it("accepts a child of a group", () => {
    expect(parseTopology(topo({ nodes: [group(), node({ parentId: "g" })], edges: [] })).ok).toBe(
      true,
    );
  });
  it("rejects a missing parent", () => {
    expect(errOf([node({ parentId: "zz" })])).toMatch(/^nodes\.0\.parentId: /);
  });
  it("rejects a non-group parent", () => {
    expect(errOf([node({ id: "p" }), node({ id: "c", parentId: "p" })])).toMatch(
      /^nodes\.1\.parentId: /,
    );
  });
  it("rejects self parent", () => {
    expect(errOf([group({ parentId: "g" })])).toMatch(/^nodes\.0\.parentId: /);
  });
  it("rejects nested groups", () => {
    expect(errOf([group(), group({ id: "g2", parentId: "g" })])).toMatch(/^nodes\.1\.parentId: /);
  });
  it("rejects duplicate edge ids", () => {
    const e = { id: "e1", source: "n2", target: "n1", kind: "traffic" };
    const r = parseTopology(topo({ edges: [e, e] }));
    expect(r.ok ? null : r.error).toMatch(/^edges\.1\.id: /);
  });
  it("rejects note/group with non-null role", () => {
    expect(errOf([node({ kind: "note", role: "other" })])).toMatch(/^nodes\.0\.role: /);
    expect(errOf([group({ role: "other" })])).toMatch(/^nodes\.0\.role: /);
  });
  it("defaults omitted replicas to 1", () => {
    const { replicas: _r, ...n } = node();
    void _r;
    const r = parseTopology(topo({ nodes: [n], edges: [] }));
    expect(r.ok && r.topology.nodes[0].replicas).toBe(1);
  });
});

describe("parseTopology hardening", () => {
  const one = (n: Record<string, unknown>) => parseTopology(topo({ nodes: [n], edges: [] }));
  const err = (r: ReturnType<typeof parseTopology>) => (r.ok ? null : r.error);
  const grp = (over: Record<string, unknown> = {}) =>
    node({ id: "g", kind: "group", role: null, size: { w: 300, h: 200 }, ...over });

  it("rejects non-positive group sizes", () => {
    expect(err(one(grp({ size: { w: 0, h: 200 } })))).toMatch(/^nodes\.0\.size\.w: /);
    expect(err(one(grp({ size: { w: 300, h: -5 } })))).toMatch(/^nodes\.0\.size\.h: /);
  });
  it("rejects node and edge ids outside [A-Za-z0-9_-]{1,64}", () => {
    expect(err(one(node({ id: "has space" })))).toMatch(/^nodes\.0\.id: /);
    expect(err(one(node({ id: "x".repeat(65) })))).toMatch(/^nodes\.0\.id: /);
    expect(one(node({ id: "V1StGXR8_Z5jdHi6B-myT" })).ok).toBe(true);
    const r = parseTopology(topo({ edges: [{ id: "e/1", source: "n2", target: "n1", kind: "traffic" }] }));
    expect(err(r)).toMatch(/^edges\.0\.id: /);
  });
  it("defaults an omitted parentId to null", () => {
    const { parentId: _p, ...n } = node();
    void _p;
    const r = one(n);
    expect(r.ok && r.topology.nodes[0].parentId).toBeNull();
  });
  it("rejects text on non-note nodes", () => {
    expect(err(one(node({ text: "hi" })))).toMatch(/^nodes\.0\.text: /);
    expect(err(one(grp({ text: "hi" })))).toMatch(/^nodes\.0\.text: /);
    expect(one(node({ kind: "note", role: null, text: "hi" })).ok).toBe(true);
  });
});

describe("parseTopology componentDefs", () => {
  const def = (over: Record<string, unknown> = {}) => ({ id: "d1", name: "Vitess", description: "", actsLike: "database", drawing: [], ...over });
  const withCustom = (over: Record<string, unknown> = {}) =>
    topo({
      componentDefs: [def()],
      nodes: [node({ id: "c1", kind: "custom:d1", role: "database" })],
      edges: [],
      ...over,
    });

  it("parses a custom node with its def", () => {
    expect(parseTopology(withCustom()).ok).toBe(true);
  });
  it("defaults componentDefs to []", () => {
    const r = parseTopology(topo());
    expect(r.ok && r.topology.componentDefs).toEqual([]);
  });
  it("rejects a custom kind with no def", () => {
    const r = parseTopology(withCustom({ nodes: [node({ id: "c1", kind: "custom:d9", role: "database" })] }));
    expect(r).toEqual({ ok: false, error: "nodes.0.kind: references missing component definition 'd9'" });
  });
  it("rejects a role mismatch for a custom kind", () => {
    const r = parseTopology(withCustom({ nodes: [node({ id: "c1", kind: "custom:d1", role: "cache" })] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/^nodes\.0\.role:/);
  });
  it("rejects duplicate def ids", () => {
    const r = parseTopology(withCustom({ componentDefs: [def(), def()] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/^componentDefs\.1\.id:/);
  });
  it("rejects a malformed drawing in a def", () => {
    const r = parseTopology(withCustom({ componentDefs: [def({ drawing: [{ type: "star" }] })] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/^componentDefs\.0\.drawing/);
  });
  it("allows customDeleted nodes", () => {
    const r = parseTopology(topo({ nodes: [node({ id: "c1", kind: "customDeleted", role: "other" })], edges: [] }));
    expect(r.ok).toBe(true);
  });
});
