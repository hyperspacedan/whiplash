import { describe, expect, it } from "vitest";
import type { Category } from "./categories";
import { fingerprint } from "./fingerprint";
import {
  CritiqueIssueSchema,
  planAiRun,
  planPrune,
  planReconcile,
  sameIssue,
  truncateIssueText,
  type CritiqueIssue,
  type IssueCandidate,
} from "./issues";
import type { RuleFinding } from "./rules";

const RULES = { name: "Rules", color: "#64748b" };
const ANA = { name: "Ana", color: "#e11d48" };
const T0 = 1000;
const NOW = 5000;

function finding(o: Partial<RuleFinding> & { category?: Category; nodeIds?: string[] } = {}): RuleFinding {
  const category = o.category ?? "spof";
  const nodeIds = o.nodeIds ?? ["db"];
  return {
    severity: "high",
    title: "db is a single point of failure",
    detail: "rule detail",
    edgeIds: [],
    fix: [{ op: "updateNodeData", nodeId: "db", field: "replicas", value: 2 }],
    fixRationale: "rule rationale",
    ...o,
    category,
    nodeIds,
    fingerprint: fingerprint(category, nodeIds),
  };
}

function issue(o: Partial<CritiqueIssue> = {}): CritiqueIssue {
  const f = finding({ category: o.category, nodeIds: o.nodeIds });
  return {
    fingerprint: f.fingerprint,
    category: f.category,
    severity: f.severity,
    title: f.title,
    detail: f.detail,
    nodeIds: f.nodeIds,
    edgeIds: f.edgeIds,
    sources: ["rule"],
    fix: f.fix,
    fixRationale: f.fixRationale,
    status: "open",
    createdBy: RULES,
    createdAt: T0,
    updatedAt: T0,
    ...o,
  };
}

function candidate(o: Partial<IssueCandidate> = {}): IssueCandidate {
  const category = o.category ?? "spof";
  const nodeIds = o.nodeIds ?? ["db"];
  return {
    category,
    severity: "medium",
    title: "AI title",
    detail: "AI detail",
    nodeIds,
    edgeIds: [],
    sources: ["ai"],
    ...o,
    fingerprint: fingerprint(category, nodeIds),
  };
}

const store = (...issues: CritiqueIssue[]) => new Map(issues.map((i) => [i.fingerprint, i]));
const NODES = new Set(["db", "gw", "svc"]);

describe("CritiqueIssueSchema", () => {
  it("accepts a valid issue and enforces the caps", () => {
    expect(CritiqueIssueSchema.safeParse(issue()).success).toBe(true);
    const bad: Partial<CritiqueIssue>[] = [
      { sources: [] },
      { sources: ["rule", "rule"] },
      { sources: ["human" as never] },
      { status: "closed" as never },
      { nodeIds: Array.from({ length: 51 }, (_, i) => `n${i}`) },
      { edgeIds: ["bad id"] },
      { createdBy: { name: "", color: "#fff" } },
      { createdBy: { name: "x".repeat(33), color: "#fff" } },
      { createdBy: { name: "x", color: "x".repeat(33) } },
      { createdAt: Number.POSITIVE_INFINITY },
      { updatedAt: Number.NaN },
      { title: "x".repeat(121) },
      { detail: "x".repeat(1001) },
      { fixRationale: "x".repeat(501) },
      { severity: "critical" as never },
      { category: "vibes" as never },
    ];
    for (const b of bad) expect(CritiqueIssueSchema.safeParse({ ...issue(), ...b }).success, JSON.stringify(b).slice(0, 60)).toBe(false);
    expect(CritiqueIssueSchema.safeParse({ ...issue(), sources: ["ai", "rule"] }).success).toBe(true);
  });
});

describe("truncateIssueText", () => {
  it("truncates title, detail and fixRationale to their caps and keeps other fields", () => {
    const t = truncateIssueText({ title: "t".repeat(200), detail: "d".repeat(2000), fixRationale: "r".repeat(600), x: 1 });
    expect([t.title.length, t.detail.length, t.fixRationale?.length, t.x]).toEqual([120, 1000, 500, 1]);
    expect("fixRationale" in truncateIssueText({ title: "a", detail: "b" })).toBe(false);
  });
});

describe("sameIssue", () => {
  it("sameIssue ignores timestamps and createdBy", () => {
    expect(sameIssue(issue(), issue({ createdAt: 1, updatedAt: 2, createdBy: ANA }))).toBe(true);
    expect(sameIssue(issue(), issue({ status: "resolved" }))).toBe(false);
    expect(sameIssue(issue(), issue({ sources: ["rule", "ai"] }))).toBe(false);
    expect(sameIssue(issue(), issue({ fix: [{ op: "updateNodeData", nodeId: "db", field: "replicas", value: 3 }] }))).toBe(false);
    expect(sameIssue(issue(), issue({ fix: undefined }))).toBe(false);
    expect(sameIssue(issue(), issue({ edgeIds: ["e1"] }))).toBe(false);
  });
});

describe("planReconcile", () => {
  it("creates rule issue", () => {
    const f = finding();
    const w = planReconcile(new Map(), [f], NODES, NOW);
    expect([...w.keys()]).toEqual([f.fingerprint]);
    const created = w.get(f.fingerprint)!;
    expect(created).toEqual({
      fingerprint: "spof:db",
      category: "spof",
      severity: "high",
      title: f.title,
      detail: f.detail,
      nodeIds: ["db"],
      edgeIds: [],
      sources: ["rule"],
      fix: f.fix,
      fixRationale: f.fixRationale,
      status: "open",
      createdBy: RULES,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(CritiqueIssueSchema.safeParse(created).success).toBe(true);
  });

  it("omits fix and fixRationale keys when the finding has none", () => {
    const f = finding({ category: "cycle", nodeIds: ["gw", "svc"], fix: undefined, fixRationale: undefined });
    const created = planReconcile(new Map(), [f], NODES, NOW).get(f.fingerprint)!;
    expect("fix" in created).toBe(false);
    expect("fixRationale" in created).toBe(false);
  });

  it("truncates long rule text so the stored value is valid", () => {
    const f = finding({ title: "x".repeat(300) });
    const created = planReconcile(new Map(), [f], NODES, NOW).get(f.fingerprint)!;
    expect(created.title).toHaveLength(120);
    expect(CritiqueIssueSchema.safeParse(created).success).toBe(true);
  });

  it("second run with same findings writes nothing", () => {
    const f = finding();
    const first = planReconcile(new Map(), [f], NODES, NOW);
    expect(planReconcile(first, [f], NODES, NOW + 1).size).toBe(0);
  });

  it("refreshes text only when sources is exactly ['rule']", () => {
    const changed = finding({ title: "new title", detail: "new detail", severity: "medium", edgeIds: ["e9"] });
    const w = planReconcile(store(issue()), [changed], NODES, NOW);
    expect(w.get("spof:db")).toMatchObject({
      title: "new title",
      detail: "new detail",
      severity: "medium",
      edgeIds: ["e9"],
      updatedAt: NOW,
      createdAt: T0,
      createdBy: RULES,
    });

    const both = issue({ sources: ["rule", "ai"], detail: "AI detail", title: "AI title" });
    expect(planReconcile(store(both), [changed], NODES, NOW).size).toBe(0);
  });

  it("reopens resolved rule issue when finding returns", () => {
    const w = planReconcile(store(issue({ status: "resolved" })), [finding()], NODES, NOW);
    expect(w.get("spof:db")).toMatchObject({ status: "open", updatedAt: NOW, createdAt: T0 });

    const both = issue({ status: "resolved", sources: ["rule", "ai"], detail: "AI detail" });
    expect(planReconcile(store(both), [finding()], NODES, NOW).get("spof:db")).toMatchObject({
      status: "open",
      detail: "AI detail",
      sources: ["rule", "ai"],
    });
  });

  it("resolves rule issue (even with ai source) when finding disappears and keeps sources", () => {
    const w = planReconcile(store(issue(), issue({ category: "latency", sources: ["rule", "ai"] })), [], NODES, NOW);
    expect(w.get("spof:db")).toMatchObject({ status: "resolved", sources: ["rule"], updatedAt: NOW });
    expect(w.get("latency:db")).toMatchObject({ status: "resolved", sources: ["rule", "ai"] });
    // already resolved: no write
    expect(planReconcile(store(issue({ status: "resolved" })), [], NODES, NOW).size).toBe(0);
  });

  it("never touches dismissed", () => {
    const d = issue({ status: "dismissed" });
    expect(planReconcile(store(d), [finding({ title: "changed" })], NODES, NOW).size).toBe(0);
    expect(planReconcile(store(d), [], NODES, NOW).size).toBe(0);
    expect(planReconcile(store(d), [], new Set(), NOW).size).toBe(0);
  });

  it("resolves any issue referencing a deleted node", () => {
    const ai = issue({ category: "security", sources: ["ai"], createdBy: ANA });
    const w = planReconcile(store(issue(), ai), [finding()], new Set(["gw"]), NOW);
    expect(w.get("spof:db")).toMatchObject({ status: "resolved" });
    expect(w.get("security:db")).toMatchObject({ status: "resolved", createdBy: ANA });
  });

  it("adopts an ai-only issue holding a live finding's key (rule unioned, reopened, AI text kept)", () => {
    for (const status of ["resolved", "open"] as const) {
      const ai = issue({ sources: ["ai"], status, title: "AI title", detail: "AI detail", createdBy: ANA });
      const w = planReconcile(store(ai), [finding()], NODES, NOW);
      expect(w.get("spof:db")).toMatchObject({
        sources: ["rule", "ai"],
        status: "open",
        title: "AI title",
        detail: "AI detail",
        createdBy: ANA,
        updatedAt: NOW,
      });
      expect(planReconcile(new Map([...store(ai), ...w]), [finding()], NODES, NOW + 1).size).toBe(0);
    }
    const dismissed = issue({ sources: ["ai"], status: "dismissed" });
    expect(planReconcile(store(dismissed), [finding()], NODES, NOW).size).toBe(0);
  });

  it("leaves ai-only issues alone", () => {
    const ai = issue({ category: "security", sources: ["ai"], status: "open" });
    const resolvedAi = issue({ category: "latency", sources: ["ai"], status: "resolved" });
    expect(planReconcile(store(ai, resolvedAi), [], NODES, NOW).size).toBe(0);
  });
});

describe("planAiRun", () => {
  it("merges sources, takes ai text, fix and rationale from one source (ai if it has a fix, else stored), severity = max", () => {
    // A candidate rationale without a fix does not replace the stored fix's rationale.
    const w = planAiRun(store(issue()), [candidate({ fixRationale: "AI rationale" })], [finding()], ANA, NOW);
    expect(w.get("spof:db")).toEqual({
      ...issue(),
      sources: ["rule", "ai"],
      title: "AI title",
      detail: "AI detail",
      fixRationale: "rule rationale",
      severity: "high",
      updatedAt: NOW,
    });

    // An AI fix without a rationale does not inherit the stored fix's rationale.
    const aiFix = [{ op: "removeEdge" as const, edgeId: "e1" }];
    const low = issue({ severity: "low" });
    const merged = planAiRun(store(low), [candidate({ fix: aiFix, severity: "medium" })], [finding()], ANA, NOW).get("spof:db")!;
    expect(merged).toMatchObject({ fix: aiFix, severity: "medium", createdBy: RULES, createdAt: T0 });
    expect(merged).not.toHaveProperty("fixRationale");

    const both = planAiRun(store(low), [candidate({ fix: aiFix, fixRationale: "AI rationale" })], [finding()], ANA, NOW);
    expect(both.get("spof:db")).toMatchObject({ fix: aiFix, fixRationale: "AI rationale" });
  });

  it("dismissed stays dismissed", () => {
    const w = planAiRun(store(issue({ status: "dismissed" })), [candidate()], [finding()], ANA, NOW);
    expect(w.get("spof:db")).toMatchObject({ status: "dismissed", sources: ["rule", "ai"] });
  });

  it("resolved ai-only reopens", () => {
    const stored = issue({ category: "security", sources: ["ai"], status: "resolved" });
    const w = planAiRun(store(stored), [candidate({ category: "security" })], [], ANA, NOW);
    expect(w.get("security:db")).toMatchObject({ status: "open" });
  });

  it("resolved rule issue whose finding is absent stays resolved", () => {
    const w = planAiRun(store(issue({ status: "resolved" })), [candidate()], [], ANA, NOW);
    expect(w.get("spof:db")).toMatchObject({ status: "resolved", sources: ["rule", "ai"] });
    // with the finding present it reopens
    expect(planAiRun(store(issue({ status: "resolved" })), [candidate()], [finding()], ANA, NOW).get("spof:db")).toMatchObject({
      status: "open",
    });
  });

  it("ai-only open issue missing from new run → resolved", () => {
    const old = issue({ category: "security", sources: ["ai"] });
    const w = planAiRun(store(old), [], [], ANA, NOW);
    expect(w.get("security:db")).toMatchObject({ status: "resolved", sources: ["ai"], updatedAt: NOW });
    // dismissed ai-only is not touched
    expect(planAiRun(store(issue({ category: "security", sources: ["ai"], status: "dismissed" })), [], [], ANA, NOW).size).toBe(0);
  });

  it("both-sourced issue missing from run loses 'ai'", () => {
    const w = planAiRun(store(issue({ sources: ["rule", "ai"] })), [], [finding()], ANA, NOW);
    expect(w.get("spof:db")).toMatchObject({ sources: ["rule"], status: "open" });
    // rule-only issue absent from the run is not touched
    expect(planAiRun(store(issue()), [], [finding()], ANA, NOW).size).toBe(0);
  });

  it("new key createdBy = by", () => {
    const c = candidate({ category: "observability", nodeIds: ["gw"] });
    const created = planAiRun(new Map(), [c], [], ANA, NOW).get(c.fingerprint)!;
    expect(created).toEqual({ ...c, status: "open", createdBy: ANA, createdAt: NOW, updatedAt: NOW });
    expect("fix" in created).toBe(false);
    expect(CritiqueIssueSchema.safeParse(created).success).toBe(true);
  });

  it("new key whose finding is live gets the rule source too", () => {
    const created = planAiRun(new Map(), [candidate()], [finding()], ANA, NOW).get("spof:db")!;
    expect(created).toMatchObject({ sources: ["rule", "ai"], status: "open", createdBy: ANA });
  });

  it("existing ai-only issue merged while its finding is live gains the rule source", () => {
    const ai = issue({ sources: ["ai"], status: "open" });
    expect(planAiRun(store(ai), [candidate()], [finding()], ANA, NOW).get("spof:db")).toMatchObject({ sources: ["rule", "ai"] });
  });

  it("replacement never resolves an issue whose finding is live", () => {
    for (const status of ["open", "resolved"] as const) {
      const ai = issue({ sources: ["ai"], status });
      expect(planAiRun(store(ai), [], [finding()], ANA, NOW).get("spof:db")).toMatchObject({ sources: ["rule"], status: "open" });
    }
    const both = issue({ sources: ["rule", "ai"], status: "open" });
    expect(planAiRun(store(both), [], [finding()], ANA, NOW).get("spof:db")).toMatchObject({ sources: ["rule"], status: "open" });
  });

  it("re-running the same AI result writes nothing", () => {
    const first = planAiRun(store(issue()), [candidate()], [finding()], ANA, NOW);
    const merged = new Map([...store(issue()), ...first]);
    expect(planAiRun(merged, [candidate()], [finding()], ANA, NOW + 1).size).toBe(0);
  });
});

describe("planPrune", () => {
  it("planPrune removes oldest resolved beyond 200 and never open ones", () => {
    const m = new Map<string, CritiqueIssue>();
    for (let i = 0; i < 150; i++) {
      const it = issue({ nodeIds: [`o${i}`], status: "open", updatedAt: i });
      m.set(it.fingerprint, it);
    }
    for (let i = 0; i < 60; i++) {
      const it = issue({ nodeIds: [`r${i}`], status: "resolved", updatedAt: 1000 - i });
      m.set(it.fingerprint, it);
    }
    const del = planPrune(m);
    expect(del).toHaveLength(10);
    // oldest resolved = smallest updatedAt = highest i
    expect(new Set(del)).toEqual(new Set(Array.from({ length: 10 }, (_, k) => `spof:r${59 - k}`)));
    expect(planPrune(m, 300)).toEqual([]);

    const allOpen = new Map([...m].filter(([, v]) => v.status === "open"));
    expect(planPrune(allOpen, 100)).toEqual([]);
  });
});
