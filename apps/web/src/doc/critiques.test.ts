import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { parseTopology, type Topology } from "../domain/topology";
import type { CritiqueIssue, IssueCandidate } from "../domain/critique/issues";
import { getBoardMaps } from "./board";
import { applyAiRun, readIssue, readIssues, reconcileRules, setIssueStatus } from "./critiques";
import { loadTopology } from "./topology";
import { createBoardUndoManager } from "./undo";

function gatewayPostgres(): Topology {
  const file = path.resolve(__dirname, "../../e2e/fixtures/gateway-postgres.json");
  const r = parseTopology(JSON.parse(readFileSync(file, "utf8")));
  if (!r.ok) throw new Error(r.error);
  return r.topology;
}

function fixtureDoc(): Y.Doc {
  const doc = new Y.Doc();
  loadTopology(doc, gatewayPostgres());
  return doc;
}

const UNBOUNDED = "unbounded_traffic:fx-db,fx-gw";
const SPOF = "spof:fx-db";

const issue = (over: Partial<CritiqueIssue> = {}): CritiqueIssue => ({
  fingerprint: "spof:a",
  category: "spof",
  severity: "high",
  title: "t",
  detail: "d",
  nodeIds: ["a"],
  edgeIds: [],
  sources: ["ai"],
  status: "open",
  createdBy: { name: "Ann", color: "#f00" },
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

describe("critiques map", () => {
  it("readIssue rejects malformed values and is memoised", () => {
    expect(readIssue(null)).toBeNull();
    expect(readIssue("x")).toBeNull();
    expect(readIssue({ ...issue(), status: "nope" })).toBeNull();
    expect(readIssue({ ...issue(), sources: [] })).toBeNull();
    const raw = issue();
    const a = readIssue(raw);
    expect(a).toEqual(raw);
    expect(readIssue(raw)).toBe(a);
    const bad = { ...issue(), severity: 3 };
    expect(readIssue(bad)).toBeNull();
    expect(readIssue(bad)).toBeNull();
  });

  it("readIssues ignores entries stored under a wrong key", () => {
    const doc = new Y.Doc();
    const { critiques } = getBoardMaps(doc);
    critiques.set("spof:a", issue());
    critiques.set("spof:b", issue()); // fingerprint is spof:a
    critiques.set("junk", { nope: true });
    const all = readIssues(doc);
    expect([...all.keys()]).toEqual(["spof:a"]);
  });

  it("reconcileRules creates spof + unbounded_traffic for gateway→postgres", () => {
    const doc = fixtureDoc();
    const r = reconcileRules(doc, 10);
    expect(r.writes).toBe(2);
    expect(r.findings.map((f) => f.fingerprint).sort()).toEqual([UNBOUNDED, SPOF].sort());
    const all = readIssues(doc);
    expect([...all.keys()].sort()).toEqual([UNBOUNDED, SPOF].sort());
    for (const i of all.values()) {
      expect(i.sources).toEqual(["rule"]);
      expect(i.status).toBe("open");
      expect(i.createdBy).toEqual({ name: "Rules", color: "#64748b" });
      expect(i.createdAt).toBe(10);
    }
  });

  it("reconcileRules twice writes 0 the second time", () => {
    const doc = fixtureDoc();
    reconcileRules(doc, 10);
    let updates = 0;
    doc.on("update", () => updates++);
    expect(reconcileRules(doc, 20).writes).toBe(0);
    expect(updates).toBe(0);
  });

  it("reconcile writes are not undoable", () => {
    const doc = fixtureDoc();
    const undo = createBoardUndoManager(doc);
    reconcileRules(doc);
    expect(readIssues(doc).size).toBe(2);
    expect(undo.canUndo()).toBe(false);
    undo.destroy();
  });

  it("two docs reconciling concurrently converge and then stop writing", () => {
    const a = fixtureDoc();
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(reconcileRules(a, 100).writes).toBe(2);
    expect(reconcileRules(b, 200).writes).toBe(2);
    const ua = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
    const ub = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
    Y.applyUpdate(b, ua);
    Y.applyUpdate(a, ub);
    expect(reconcileRules(a, 300).writes).toBe(0);
    expect(reconcileRules(b, 400).writes).toBe(0);
    expect(readIssues(a)).toEqual(readIssues(b));
    expect(readIssues(a).size).toBe(2);
  });

  it("applyAiRun merges with rule issue (sources rule+ai)", () => {
    const doc = fixtureDoc();
    reconcileRules(doc, 10);
    const ai: IssueCandidate = {
      fingerprint: UNBOUNDED,
      category: "unbounded_traffic",
      severity: "medium",
      title: "AI title",
      detail: "AI detail",
      nodeIds: ["fx-db", "fx-gw"],
      edgeIds: ["fx-e1"],
      sources: ["ai"],
    };
    const writes = applyAiRun(doc, [ai], { name: "Ann", color: "#f00" }, 20);
    expect(writes).toBe(1);
    const merged = readIssues(doc).get(UNBOUNDED)!;
    expect(merged.sources).toEqual(["rule", "ai"]);
    expect(merged.title).toBe("AI title");
    expect(merged.severity).toBe("high"); // never lowered
    expect(merged.createdBy).toEqual({ name: "Rules", color: "#64748b" });
    expect(merged.updatedAt).toBe(20);
    // the rule-only spof issue is untouched
    expect(readIssues(doc).get(SPOF)!.sources).toEqual(["rule"]);
    expect(reconcileRules(doc, 30).writes).toBe(0);
  });

  it("applyAiRun prunes the oldest resolved issues past the cap", () => {
    const doc = new Y.Doc();
    const { critiques } = getBoardMaps(doc);
    doc.transact(() => {
      for (let i = 0; i < 201; i++) {
        const fp = `spof:n${i}`;
        critiques.set(fp, issue({ fingerprint: fp, nodeIds: [`n${i}`], status: "resolved", updatedAt: i }));
      }
    });
    applyAiRun(doc, [], { name: "Ann", color: "#f00" }, 1000);
    expect(critiques.size).toBe(200);
    expect(critiques.has("spof:n0")).toBe(false);
  });

  it("reconcileRules alone prunes the oldest resolved issues past the cap, never open ones", () => {
    const doc = fixtureDoc();
    const { critiques } = getBoardMaps(doc);
    const openFps: string[] = [];
    doc.transact(() => {
      for (let i = 0; i < 210; i++) {
        const fp = `spof:n${i}`;
        critiques.set(fp, issue({ fingerprint: fp, nodeIds: [`n${i}`], status: "resolved", updatedAt: i }));
      }
      // AI-only open issues on live nodes stay open through a reconcile; they are older than all of the above.
      for (const cat of ["observability", "security", "latency"] as const) {
        const fp = `${cat}:fx-gw`;
        openFps.push(fp);
        critiques.set(fp, issue({ fingerprint: fp, category: cat, nodeIds: ["fx-gw"], updatedAt: 0, createdAt: 0 }));
      }
    });
    const { writes } = reconcileRules(doc, 1000);
    // 210 resolved + 3 open AI + 2 new rule issues = 215 → the 15 oldest resolved go.
    expect(critiques.size).toBe(200);
    expect(writes).toBe(2 + 15);
    for (let i = 0; i < 15; i++) expect(critiques.has(`spof:n${i}`)).toBe(false);
    expect(critiques.has("spof:n15")).toBe(true);
    for (const fp of [...openFps, SPOF, UNBOUNDED]) expect(readIssues(doc).get(fp)!.status).toBe("open");
    expect(reconcileRules(doc, 1001).writes).toBe(0);
  });

  it("setIssueStatus dismiss survives reconcile", () => {
    const doc = fixtureDoc();
    reconcileRules(doc, 10);
    setIssueStatus(doc, SPOF, "dismissed", 20);
    const dismissed = readIssues(doc).get(SPOF)!;
    expect(dismissed.status).toBe("dismissed");
    expect(dismissed.updatedAt).toBe(20);
    expect(reconcileRules(doc, 30).writes).toBe(0);
    expect(readIssues(doc).get(SPOF)!.status).toBe("dismissed");
  });

  it("setIssueStatus ignores unknown keys and no-op changes", () => {
    const doc = fixtureDoc();
    reconcileRules(doc, 10);
    let updates = 0;
    doc.on("update", () => updates++);
    setIssueStatus(doc, "spof:nope", "dismissed");
    setIssueStatus(doc, SPOF, "open");
    expect(updates).toBe(0);
  });
});
