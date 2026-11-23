import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { IssueCandidate } from "../domain/critique/issues";
import type { Patch } from "../domain/critique/patches";
import { parseTopology, type Topology } from "../domain/topology";
import { applyFix, applyIssueFix } from "./applyFix";
import { getBoardMaps } from "./board";
import { applyAiRun, readIssues, reconcileRules, setIssueStatus } from "./critiques";
import { removeEdges } from "./edges";
import { createFlowStore } from "./flowStore";
import { addNode } from "./nodes";
import { docToTopology, loadTopology } from "./topology";
import { createBoardUndoManager, createGestureController } from "./undo";

function gatewayPostgres(): Topology {
  const file = path.resolve(__dirname, "../../e2e/fixtures/gateway-postgres.json");
  const r = parseTopology(JSON.parse(readFileSync(file, "utf8")));
  if (!r.ok) throw new Error(r.error);
  return r.topology;
}

function setup() {
  const doc = new Y.Doc();
  loadTopology(doc, gatewayPostgres());
  const undo = createBoardUndoManager(doc);
  const gestures = createGestureController(undo);
  return { doc, undo, gestures };
}

const UNBOUNDED = "unbounded_traffic:fx-db,fx-gw";
const SPOF = "spof:fx-db";
const CACHE_FIX: Patch[] = [{ op: "insertBetween", edgeId: "fx-e1", kind: "redis", label: "Cache" }];
const SPOF_FIX: Patch[] = [
  { op: "addNode", ref: "replica", kind: "postgres", label: "main-db replica", near: "fx-db" },
  { op: "addEdge", source: "fx-db", target: "replica", kind: "replication" },
];
const ANN = { name: "Ann", color: "#f00" };

const edgeTriples = (doc: Y.Doc) =>
  docToTopology(doc)
    .edges.map((e) => `${e.source}>${e.target}:${e.kind}`)
    .sort();

function mustOk(r: ReturnType<typeof applyFix>): string[] {
  if (!r.ok) throw new Error(r.detail);
  return r.createdNodeIds;
}

describe("applyFix", () => {
  it("insertBetween redis on fx-e1 replaces the edge with gw→redis→db in one undo step", () => {
    const { doc, undo, gestures } = setup();
    const [redis] = mustOk(applyFix(doc, CACHE_FIX, gestures));
    const t = docToTopology(doc);
    const node = t.nodes.find((n) => n.id === redis)!;
    expect(node.kind).toBe("redis");
    expect(node.label).toBe("Cache");
    expect(node.parentId).toBeNull();
    expect(t.edges.some((e) => e.id === "fx-e1")).toBe(false);
    expect(edgeTriples(doc)).toEqual([`${redis}>fx-db:traffic`, `fx-gw>${redis}:traffic`].sort());

    undo.undo();
    const after = docToTopology(doc);
    expect(after.nodes.map((n) => n.id)).toEqual(["fx-db", "fx-gw"]);
    expect(after.edges).toEqual([{ id: "fx-e1", source: "fx-gw", target: "fx-db", kind: "traffic" }]);
    expect(undo.canUndo()).toBe(false);
  });

  it("insertBetween keeps the original edge's kind and places inside a shared group", () => {
    const doc = new Y.Doc();
    const g = addNode(doc, { kind: "group", position: { x: 1000, y: 1000 } });
    const a = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 }, parentId: g });
    const b = addNode(doc, { kind: "postgres", position: { x: 0, y: 200 }, parentId: g });
    const { edges } = getBoardMaps(doc);
    doc.transact(() => edges.set("e1", { id: "e1", source: a, target: b, kind: "replication" }));
    const [n] = mustOk(applyFix(doc, [{ op: "insertBetween", edgeId: "e1", kind: "redis", label: "Mid" }], createGestureController(null)));
    const node = docToTopology(doc).nodes.find((x) => x.id === n)!;
    expect(node.parentId).toBe(g);
    expect(node.position).toEqual({ x: 220, y: 100 }); // midpoint (0,100) + 220 px right, in the group's space
    expect(edgeTriples(doc)).toEqual([`${a}>${n}:replication`, `${n}>${b}:replication`].sort());
  });

  it("insertBetween across groups places at the absolute midpoint with no parent", () => {
    const doc = new Y.Doc();
    const g = addNode(doc, { kind: "group", position: { x: 1000, y: 0 } });
    const a = addNode(doc, { kind: "apiGateway", position: { x: 0, y: 0 } });
    const b = addNode(doc, { kind: "postgres", position: { x: 0, y: 400 }, parentId: g });
    const { edges } = getBoardMaps(doc);
    doc.transact(() => edges.set("e1", { id: "e1", source: a, target: b, kind: "traffic" }));
    const [n] = mustOk(applyFix(doc, [{ op: "insertBetween", edgeId: "e1", kind: "redis", label: "Mid" }], createGestureController(null)));
    const node = docToTopology(doc).nodes.find((x) => x.id === n)!;
    expect(node.parentId).toBeNull();
    expect(node.position).toEqual({ x: 500 + 220, y: 200 });
  });

  it("after fix, reconcile resolves unbounded_traffic (sources rule+ai) and undo + reconcile reopens it", () => {
    const { doc, undo, gestures } = setup();
    reconcileRules(doc, 1);
    const ai: IssueCandidate = {
      fingerprint: UNBOUNDED,
      category: "unbounded_traffic",
      severity: "high",
      title: "AI says cache",
      detail: "d",
      nodeIds: ["fx-gw", "fx-db"],
      edgeIds: ["fx-e1"],
      sources: ["ai"],
      fix: CACHE_FIX,
    };
    applyAiRun(doc, [ai], ANN, 2);
    expect(readIssues(doc).get(UNBOUNDED)!.sources).toEqual(["rule", "ai"]);

    mustOk(applyFix(doc, CACHE_FIX, gestures, { resolveFingerprint: UNBOUNDED }));
    // A rule issue is left to the reconciler.
    expect(readIssues(doc).get(UNBOUNDED)!.status).toBe("open");
    reconcileRules(doc, 3);
    const resolved = readIssues(doc).get(UNBOUNDED)!;
    expect(resolved.status).toBe("resolved");
    expect(resolved.sources).toEqual(["rule", "ai"]);

    undo.undo();
    reconcileRules(doc, 4);
    expect(readIssues(doc).get(UNBOUNDED)!.status).toBe("open");
  });

  it("stale when the target edge was deleted by a peer", () => {
    const { doc, gestures } = setup();
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
    const sv = Y.encodeStateVector(peer);
    removeEdges(peer, ["fx-e1"]);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, sv));

    const before = Y.encodeStateVector(doc);
    const r = applyFix(doc, CACHE_FIX, gestures);
    expect(r).toMatchObject({ ok: false, reason: "stale" });
    if (!r.ok) expect(r.detail).toMatch(/fx-e1/);
    expect(Y.encodeStateVector(doc)).toEqual(before);
    expect(docToTopology(doc).nodes).toHaveLength(2);
  });

  it("a pending coalesced drag tick lands in its own undo step", () => {
    const doc = new Y.Doc();
    loadTopology(doc, gatewayPostgres());
    const undo = createBoardUndoManager(doc);
    const frames: (() => void)[] = [];
    const store = createFlowStore(doc, {
      schedule: (cb) => {
        frames.push(cb);
        return () => {};
      },
    });
    const gestures = createGestureController(undo, store.flush);
    store.onNodesChange([{ type: "position", id: "fx-db", position: { x: 500, y: 500 }, dragging: true }]);
    expect(frames).toHaveLength(1); // scheduled, not yet written
    const pos = () => docToTopology(doc).nodes.find((n) => n.id === "fx-db")!.position;
    expect(pos()).toEqual({ x: 120, y: 260 });

    mustOk(applyFix(doc, CACHE_FIX, gestures));
    expect(pos()).toEqual({ x: 500, y: 500 });

    undo.undo();
    expect(edgeTriples(doc)).toEqual(["fx-gw>fx-db:traffic"]);
    expect(docToTopology(doc).nodes).toHaveLength(2);
    expect(pos()).toEqual({ x: 500, y: 500 });

    undo.undo();
    expect(pos()).toEqual({ x: 120, y: 260 });
    store.destroy();
    undo.destroy();
  });

  it("spof fix adds a replica of the same kind near the original plus a replication edge", () => {
    const { doc, gestures } = setup();
    reconcileRules(doc, 1);
    const [replica] = mustOk(applyFix(doc, SPOF_FIX, gestures));
    const t = docToTopology(doc);
    const node = t.nodes.find((n) => n.id === replica)!;
    expect(node.kind).toBe("postgres");
    expect(node.label).toBe("main-db replica");
    expect(node.parentId).toBeNull();
    expect(node.position).toEqual({ x: 120 + 220, y: 260 });
    expect(edgeTriples(doc)).toContain(`fx-db>${replica}:replication`);
    reconcileRules(doc, 2);
    expect(readIssues(doc).get(SPOF)!.status).toBe("resolved");
  });

  it("addNode data fields, addNode without near, and a duplicate addEdge as a no-op", () => {
    const { doc, undo, gestures } = setup();
    const patches: Patch[] = [
      { op: "addNode", ref: "q", kind: "redis", label: "Q", data: { replicas: 3, notes: "hi", capacityRps: 10 } },
      { op: "addEdge", source: "fx-gw", target: "fx-db", kind: "traffic" }, // duplicate of fx-e1
      { op: "addEdge", source: "fx-gw", target: "q", kind: "traffic" },
    ];
    const [q] = mustOk(applyFix(doc, patches, gestures));
    const t = docToTopology(doc);
    const node = t.nodes.find((n) => n.id === q)!;
    expect(node).toMatchObject({ replicas: 3, notes: "hi", capacityRps: 10, rps: null, parentId: null });
    expect(node.position).toEqual({ x: 220, y: 0 });
    expect(t.edges).toHaveLength(2);
    undo.undo();
    expect(docToTopology(doc).nodes).toHaveLength(2);
    expect(undo.canUndo()).toBe(false);
  });

  it("ai-only issue is resolved after its fix; rule issue is left to the reconciler", () => {
    const { doc, undo, gestures } = setup();
    reconcileRules(doc, 1);
    const fp = "observability:fx-gw";
    const fix: Patch[] = [{ op: "updateNodeData", nodeId: "fx-gw", field: "notes", value: "add tracing" }];
    applyAiRun(
      doc,
      [{ fingerprint: fp, category: "observability", severity: "low", title: "t", detail: "d", nodeIds: ["fx-gw"], edgeIds: [], sources: ["ai"], fix }],
      ANN,
      2,
    );
    expect(readIssues(doc).get(fp)!.sources).toEqual(["ai"]);
    mustOk(applyFix(doc, fix, gestures, { resolveFingerprint: fp }));
    expect(readIssues(doc).get(fp)!.status).toBe("resolved");
    expect(docToTopology(doc).nodes.find((n) => n.id === "fx-gw")!.notes).toBe("add tracing");

    mustOk(applyFix(doc, SPOF_FIX, gestures, { resolveFingerprint: SPOF }));
    expect(readIssues(doc).get(SPOF)!.status).toBe("open");

    // The resolve write is not part of the fix's undo step.
    undo.undo();
    undo.undo();
    expect(readIssues(doc).get(fp)!.status).toBe("resolved");
    expect(docToTopology(doc).nodes.find((n) => n.id === "fx-gw")!.notes).toBe("");
  });

  it("calls endGesture before and after the fix", () => {
    const { doc } = setup();
    const endGesture = vi.fn();
    mustOk(applyFix(doc, CACHE_FIX, { endGesture }));
    expect(endGesture).toHaveBeenCalledTimes(2);
  });
});

describe("applyIssueFix (the card's Fix)", () => {
  const countKind = (doc: Y.Doc, kind: string) => docToTopology(doc).nodes.filter((n) => n.kind === kind).length;

  /** What one click on Fix does: apply the stored fix, then reconcile at once. */
  function click(doc: Y.Doc, gestures: ReturnType<typeof setup>["gestures"], fp: string) {
    const r = applyIssueFix(doc, fp, gestures);
    if (r.ok) reconcileRules(doc);
    return r;
  }

  it("a double click on the spof Fix adds exactly one replica", () => {
    const { doc, gestures } = setup();
    reconcileRules(doc, 1);
    expect(click(doc, gestures, SPOF).ok).toBe(true);
    expect(readIssues(doc).get(SPOF)!.status).toBe("resolved");
    expect(click(doc, gestures, SPOF)).toEqual({ ok: false, reason: "closed" });
    expect(countKind(doc, "postgres")).toBe(2);
  });

  it("a double click on the unbounded Fix adds exactly one redis and is not reported stale", () => {
    const { doc, gestures } = setup();
    reconcileRules(doc, 1);
    expect(click(doc, gestures, UNBOUNDED).ok).toBe(true);
    expect(click(doc, gestures, UNBOUNDED)).toEqual({ ok: false, reason: "closed" });
    expect(countKind(doc, "redis")).toBe(1);
  });

  it("does nothing for a dismissed or resolved issue, or an unknown key", () => {
    const { doc, gestures } = setup();
    reconcileRules(doc, 1);
    setIssueStatus(doc, SPOF, "dismissed");
    expect(applyIssueFix(doc, SPOF, gestures)).toEqual({ ok: false, reason: "closed" });
    setIssueStatus(doc, SPOF, "resolved");
    expect(applyIssueFix(doc, SPOF, gestures)).toEqual({ ok: false, reason: "closed" });
    expect(applyIssueFix(doc, "nope:x", gestures)).toEqual({ ok: false, reason: "closed" });
    expect(countKind(doc, "postgres")).toBe(1);
  });

  it("an open issue whose fix went stale reports stale and writes nothing", () => {
    const { doc, gestures } = setup();
    reconcileRules(doc, 1);
    removeEdges(doc, ["fx-e1"]);
    // Not reconciled yet: the stored issue is still open with its old fix.
    const r = applyIssueFix(doc, UNBOUNDED, gestures);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe("stale");
    expect(countKind(doc, "redis")).toBe(0);
  });
});
