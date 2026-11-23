import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseTopology, type Topology } from "../topology";
import { PatchSchema, validatePatches, type Patch } from "./patches";
import { runRules } from "./rules";

function fixture(): Topology {
  const file = path.resolve(__dirname, "../../../e2e/fixtures/gateway-postgres.json");
  const r = parseTopology(JSON.parse(readFileSync(file, "utf8")));
  if (!r.ok) throw new Error(r.error);
  return r.topology;
}

const withNote = (t: Topology): Topology => ({
  ...t,
  nodes: [
    ...t.nodes,
    {
      id: "fx-note",
      kind: "note",
      role: null,
      label: "",
      rps: null,
      capacityRps: null,
      replicas: 1,
      notes: "",
      text: "hi",
      parentId: null,
      position: { x: 0, y: 0 },
    },
  ],
});

describe("PatchSchema", () => {
  const upd = (field: string, value: unknown) => ({ op: "updateNodeData", nodeId: "n1", field, value });
  const rows: [string, unknown, boolean][] = [
    ["addNode minimal", { op: "addNode", ref: "a", kind: "redis", label: "Cache" }, true],
    ["addNode with near and data", { op: "addNode", ref: "r_1", kind: "redis", label: "C", near: "n1", data: { rps: 5, replicas: 2, notes: "x", capacityRps: null } }, true],
    ["ref must start with a lowercase letter", { op: "addNode", ref: "1a", kind: "redis", label: "C" }, false],
    ["ref rejects uppercase", { op: "addNode", ref: "aB", kind: "redis", label: "C" }, false],
    ["ref max 16 chars", { op: "addNode", ref: "a".repeat(17), kind: "redis", label: "C" }, false],
    ["ref 16 chars ok", { op: "addNode", ref: "a".repeat(16), kind: "redis", label: "C" }, true],
    ["addNode data rejects unknown field", { op: "addNode", ref: "a", kind: "redis", label: "C", data: { label: "x" } }, false],
    ["addNode data replicas int", { op: "addNode", ref: "a", kind: "redis", label: "C", data: { replicas: 1.5 } }, false],
    ["addNode data rps >= 0", { op: "addNode", ref: "a", kind: "redis", label: "C", data: { rps: -1 } }, false],
    ["addNode data notes <= 1000", { op: "addNode", ref: "a", kind: "redis", label: "C", data: { notes: "x".repeat(1001) } }, false],
    ["addEdge traffic", { op: "addEdge", source: "a", target: "b", kind: "traffic" }, true],
    ["addEdge replication", { op: "addEdge", source: "a", target: "b", kind: "replication" }, true],
    ["addEdge rejects other kinds", { op: "addEdge", source: "a", target: "b", kind: "control" }, false],
    ["removeEdge", { op: "removeEdge", edgeId: "e1" }, true],
    ["removeEdge rejects a bad id", { op: "removeEdge", edgeId: "e 1" }, false],
    ["insertBetween", { op: "insertBetween", edgeId: "e1", kind: "redis", label: "Cache" }, true],
    ["unknown op", { op: "deleteNode", nodeId: "n1" }, false],
    ["unknown key", { op: "removeEdge", edgeId: "e1", extra: 1 }, false],
    ["label 1 char", upd("label", "x"), true],
    ["label 80 chars", upd("label", "x".repeat(80)), true],
    ["label empty", upd("label", ""), false],
    ["label 81 chars", upd("label", "x".repeat(81)), false],
    ["label not a number", upd("label", 3), false],
    ["rps 0", upd("rps", 0), true],
    ["rps null", upd("rps", null), true],
    ["rps negative", upd("rps", -1), false],
    ["rps string", upd("rps", "5"), false],
    ["capacityRps null", upd("capacityRps", null), true],
    ["capacityRps negative", upd("capacityRps", -0.5), false],
    ["replicas 1", upd("replicas", 1), true],
    ["replicas 100", upd("replicas", 100), true],
    ["replicas 0", upd("replicas", 0), false],
    ["replicas 101", upd("replicas", 101), false],
    ["replicas non-int", upd("replicas", 2.5), false],
    ["replicas null", upd("replicas", null), false],
    ["notes empty", upd("notes", ""), true],
    ["notes 1001", upd("notes", "x".repeat(1001)), false],
    ["unknown field", upd("kind", "redis"), false],
  ];
  it.each(rows)("%s", (_name, input, ok) => {
    expect(PatchSchema.safeParse(input).success).toBe(ok);
  });
});

describe("validatePatches (gateway-postgres)", () => {
  const t = fixture();
  const check = (patches: Patch[], topo = t) => validatePatches(topo, patches);

  it("accepts the rule fixes from Task 1", () => {
    const fixes = runRules(t).flatMap((f) => (f.fix ? [f.fix] : []));
    expect(fixes.length).toBeGreaterThanOrEqual(2);
    for (const fix of fixes) expect(check(fix)).toEqual({ ok: true });
  });

  it("a node with a 100-char label has a SPOF fix that passes PatchSchema and validatePatches", () => {
    const long = { ...t, nodes: t.nodes.map((n) => (n.id === "fx-db" ? { ...n, label: "L".repeat(100) } : n)) };
    const spof = runRules(long).find((f) => f.category === "spof")!;
    expect(spof.fix).toBeDefined();
    for (const p of spof.fix!) expect(PatchSchema.safeParse(p).success).toBe(true);
    expect(spof.fix![0]).toMatchObject({ op: "addNode", label: `${"L".repeat(72)} replica` });
    expect(check(spof.fix!, long)).toEqual({ ok: true });
    for (const f of runRules(long)) if (f.fix) expect(check(f.fix, long)).toEqual({ ok: true });
  });

  it("rejects insertBetween on a missing edge", () => {
    expect(check([{ op: "insertBetween", edgeId: "nope", kind: "redis", label: "C" }]).ok).toBe(false);
  });

  it("rejects addEdge to a note", () => {
    expect(check([{ op: "addEdge", source: "fx-gw", target: "fx-note", kind: "traffic" }], withNote(t)).ok).toBe(false);
  });

  it("rejects a ref used before it is defined", () => {
    expect(
      check([
        { op: "addEdge", source: "fx-db", target: "r", kind: "replication" },
        { op: "addNode", ref: "r", kind: "postgres", label: "R", near: "fx-db" },
      ]).ok,
    ).toBe(false);
  });

  it("rejects addNode kind custom:missing", () => {
    expect(check([{ op: "addNode", ref: "a", kind: "custom:missing", label: "A" }]).ok).toBe(false);
  });

  it("accepts custom:<id> when the def exists", () => {
    const topo = { ...t, componentDefs: [{ id: "vt", name: "Vt", description: "", actsLike: "database", drawing: { v: 1, strokes: [] } }] } as unknown as Topology;
    expect(check([{ op: "addNode", ref: "a", kind: "custom:vt", label: "A" }], topo)).toEqual({ ok: true });
  });

  it("rejects note, group, customDeleted and unknown kinds", () => {
    for (const kind of ["note", "group", "customDeleted", "spaceship"]) {
      expect(check([{ op: "addNode", ref: "a", kind, label: "A" }]).ok).toBe(false);
      expect(check([{ op: "insertBetween", edgeId: "fx-e1", kind, label: "A" }]).ok).toBe(false);
    }
  });

  it("rejects duplicate refs and more than 10 patches", () => {
    const add = (ref: string): Patch => ({ op: "addNode", ref, kind: "redis", label: "C" });
    expect(check([add("a"), add("a")]).ok).toBe(false);
    expect(check(Array.from({ length: 10 }, (_, i) => add(`a${i}`)))).toEqual({ ok: true });
    expect(check(Array.from({ length: 11 }, (_, i) => add(`a${i}`))).ok).toBe(false);
  });

  it("rejects unknown node ids, a missing near, and a removed edge used again", () => {
    expect(check([{ op: "updateNodeData", nodeId: "ghost", field: "replicas", value: 2 }]).ok).toBe(false);
    expect(check([{ op: "addNode", ref: "a", kind: "redis", label: "C", near: "ghost" }]).ok).toBe(false);
    expect(check([{ op: "removeEdge", edgeId: "fx-e1" }, { op: "insertBetween", edgeId: "fx-e1", kind: "redis", label: "C" }]).ok).toBe(false);
    expect(check([{ op: "insertBetween", edgeId: "fx-e1", kind: "redis", label: "C" }, { op: "removeEdge", edgeId: "fx-e1" }]).ok).toBe(false);
  });

  it("rejects a patch that fails the schema", () => {
    expect(check([{ op: "updateNodeData", nodeId: "fx-db", field: "replicas", value: 0 }]).ok).toBe(false);
  });

  it("allows an edge between an earlier ref and an existing node", () => {
    expect(
      check([
        { op: "addNode", ref: "r", kind: "postgres", label: "R", near: "fx-db" },
        { op: "addEdge", source: "fx-db", target: "r", kind: "replication" },
      ]),
    ).toEqual({ ok: true });
  });
});
