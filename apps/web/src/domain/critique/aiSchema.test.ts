import { describe, expect, it } from "vitest";
import { runCritique } from "../../critic/runCritique";
import type { CriticClient } from "../../critic/types";
import { AiCritiqueSchema, aiCritiqueJsonSchema, guardAiCritique, parseAiCritique, type AiCritique } from "./aiSchema";
import { DETAIL_MAX, IDS_MAX, TITLE_MAX } from "./issues";
import { gatewayToDb, topo } from "./testing";

type Issue = AiCritique["issues"][number];
const issue = (o: Partial<Issue> = {}): Issue => ({
  category: "latency",
  severity: "medium",
  title: "t",
  detail: "d",
  nodeIds: ["gw"],
  edgeIds: [],
  fix: null,
  fixRationale: null,
  ...o,
});

const FORBIDDEN = ["oneOf", "minLength", "maxLength", "minimum", "maximum", "pattern", "exclusiveMinimum", "exclusiveMaximum"];

function walk(node: unknown, visit: (o: Record<string, unknown>) => void): void {
  if (Array.isArray(node)) node.forEach((n) => walk(n, visit));
  else if (node !== null && typeof node === "object") {
    const o = node as Record<string, unknown>;
    visit(o);
    Object.values(o).forEach((v) => walk(v, visit));
  }
}

describe("AiCritiqueSchema", () => {
  it("JSON schema has no oneOf/minLength/maxLength/minimum/maximum/pattern and every object has additionalProperties false", () => {
    const schema = aiCritiqueJsonSchema();
    let objects = 0;
    walk(schema, (o) => {
      for (const k of FORBIDDEN) expect(o, `forbidden ${k}`).not.toHaveProperty(k);
      expect(o).not.toHaveProperty("$ref");
      if (o.type === "object") {
        objects++;
        expect(o.additionalProperties).toBe(false);
        // OpenAI strict mode: every property is required.
        expect([...((o.required as string[]) ?? [])].sort()).toEqual(Object.keys(o.properties as object).sort());
      }
    });
    // root, issue, addNode, addNode.data, addEdge, removeEdge, updateNodeData, insertBetween
    expect(objects).toBe(8);
    expect(JSON.stringify(schema)).toContain('"anyOf"');
  });

  it("rejects an unknown op and an extra key on the raw object", () => {
    const bad = { issues: [issue({ fix: [{ op: "deleteNode", nodeId: "gw" } as never] })] };
    expect(AiCritiqueSchema.safeParse(bad).success).toBe(false);
    expect(AiCritiqueSchema.safeParse({ issues: [{ ...issue(), extra: 1 }] }).success).toBe(false);
  });
});

describe("guardAiCritique", () => {
  it("adds each surviving edge's endpoints to nodeIds, so edge-only issues get distinct fingerprints", () => {
    const t = topo({
      nodes: [
        { id: "gw", kind: "apiGateway", role: "gateway" },
        { id: "db", kind: "postgres", role: "database" },
        { id: "svc", kind: "service", role: "service" },
      ],
      edges: [
        { id: "e1", source: "gw", target: "db" },
        { id: "e2", source: "svc", target: "db" },
      ],
    });
    const out = guardAiCritique(
      {
        issues: [
          issue({ category: "latency", nodeIds: [], edgeIds: ["e1"] }),
          issue({ category: "latency", nodeIds: [], edgeIds: ["e2", "ghost"] }),
          // Named nodes come first; endpoints already named are not repeated.
          issue({ category: "security", nodeIds: ["svc", "gw"], edgeIds: ["e1"] }),
        ],
      },
      t,
    );
    expect(out.map((c) => c.fingerprint)).toEqual(["latency:db,gw", "latency:db,svc", "security:db,gw,svc"]);
    expect(out[0].nodeIds).toEqual(["gw", "db"]);
    expect(out[1].nodeIds).toEqual(["svc", "db"]);
    expect(out[1].edgeIds).toEqual(["e2"]);
    expect(out[2].nodeIds).toEqual(["svc", "gw", "db"]);
  });

  it("caps nodeIds at IDS_MAX after adding edge endpoints", () => {
    const n = IDS_MAX + 10;
    const t = topo({
      nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, kind: "service", role: "service" as const })),
      edges: Array.from({ length: n - 1 }, (_, i) => ({ id: `e${i}`, source: `n${i}`, target: `n${i + 1}` })),
    });
    const [c] = guardAiCritique(
      { issues: [issue({ nodeIds: [], edgeIds: Array.from({ length: IDS_MAX }, (_, i) => `e${i}`) })] },
      t,
    );
    expect(c.nodeIds).toHaveLength(IDS_MAX);
    expect(c.nodeIds[0]).toBe("n0");
  });

  it("guard drops unknown ids, drops issues left without ids, drops invalid/stale patches but keeps the issue, truncates text, caps at 50, dedupes fingerprints", async () => {
    const t = gatewayToDb();
    const insert = { op: "insertBetween" as const, edgeId: "e1", kind: "redis", label: "Cache" };
    const head: Issue[] = [
      // 0: unknown ids are dropped; the 10 KB title and long detail are truncated; valid fix kept
      issue({
        category: "unbounded_traffic",
        severity: "high",
        title: "x".repeat(10 * 1024),
        detail: "y".repeat(5000),
        nodeIds: ["db", "ghost", "gw", "gw"],
        edgeIds: ["e1", "nope"],
        fix: [insert],
        fixRationale: "cache it",
      }),
      // 1: only unknown ids → dropped
      issue({ category: "security", nodeIds: ["ghost"], edgeIds: ["nope"] }),
      // 2: a patch with kind 'note' fails validatePatches → whole fix dropped, issue kept
      issue({
        category: "data_consistency",
        nodeIds: ["db"],
        fix: [
          { op: "updateNodeData", nodeId: "db", field: "replicas", value: 2 },
          { op: "addNode", ref: "n", kind: "note", label: "x", near: "db", data: null },
        ],
        fixRationale: "why",
      }),
      // 3: schema-valid but PatchSchema-invalid value (replicas 0) and a stale edge → fix dropped
      issue({ category: "security", nodeIds: ["gw"], fix: [{ op: "updateNodeData", nodeId: "gw", field: "replicas", value: 0 }] }),
      issue({ category: "cycle", nodeIds: ["gw"], fix: [{ op: "removeEdge", edgeId: "gone" }] }),
      // 5: duplicate fingerprint of 0 → first wins
      issue({ category: "unbounded_traffic", title: "dup", nodeIds: ["gw", "db"] }),
    ];
    // 300 issues in all. The filler collapses to two fingerprints (dedupe, first wins); the cap is
    // checked below on a board with enough nodes for 300 distinct fingerprints.
    const filler: Issue[] = Array.from({ length: 300 - head.length }, (_, i) =>
      issue({ category: "other", title: `f${i}`, nodeIds: i % 2 ? ["gw"] : ["db"], edgeIds: [] }),
    );
    const raw: AiCritique = { issues: [...head, ...filler] };
    expect(AiCritiqueSchema.safeParse(raw).success).toBe(true);

    const out = guardAiCritique(raw, t);
    const fps = out.map((c) => c.fingerprint);
    expect(new Set(fps).size).toBe(fps.length);

    const ut = out.find((c) => c.fingerprint === "unbounded_traffic:db,gw")!;
    expect(ut.title).toHaveLength(TITLE_MAX);
    expect(ut.detail).toHaveLength(DETAIL_MAX);
    expect(ut.nodeIds).toEqual(["db", "gw"]);
    expect(ut.edgeIds).toEqual(["e1"]);
    expect(ut.sources).toEqual(["ai"]);
    expect(ut.fix).toEqual([insert]);
    expect(ut.fixRationale).toBe("cache it");

    expect(out.some((c) => c.category === "security" && c.nodeIds.length === 0)).toBe(false);
    for (const cat of ["data_consistency", "security", "cycle"]) {
      const c = out.find((x) => x.category === cat)!;
      expect(c, cat).toBeDefined();
      expect(c.fix, cat).toBeUndefined();
      expect(c.fixRationale, cat).toBeUndefined();
    }
    expect(out.filter((c) => c.category === "other").map((c) => c.title)).toEqual(["f0", "f1"]);

    // Cap: 300 unique fingerprints over a board with 300 nodes → 50 kept, in order.
    const big = {
      ...t,
      nodes: Array.from({ length: 300 }, (_, i) => ({ ...t.nodes[0], id: `n${i}`, label: `n${i}` })),
      edges: [],
    };
    const many: AiCritique = { issues: big.nodes.map((n) => issue({ nodeIds: [n.id], title: n.id })) };
    const capped = guardAiCritique(many, big);
    expect(capped).toHaveLength(50);
    expect(capped[49].title).toBe("n49");

    // An op outside the enum fails the strict parse; the lenient pass keeps the response and only
    // that issue loses its fix (plan Review Focus 1).
    const client: CriticClient = {
      provider: "mock",
      model: "m",
      complete: async () => ({
        issues: [...head, issue({ category: "latency", nodeIds: ["db"], fix: [{ op: "explode", edgeId: "e1" } as never], fixRationale: "boom" })],
      }),
    };
    const r = await runCritique(t, client);
    const exploded = r.issues.find((c) => c.fingerprint === "latency:db")!;
    expect(exploded).toBeDefined();
    expect(exploded.fix).toBeUndefined();
    expect(exploded.fixRationale).toBeUndefined();
    const merged = r.issues.find((c) => c.fingerprint === "unbounded_traffic:db,gw")!;
    expect(merged.sources).toEqual(["rule", "ai"]);
    expect(merged.fix).toEqual([insert]);
    expect(r.issues.some((c) => c.category === "data_consistency")).toBe(true);
  });
});

describe("parseAiCritique", () => {
  it("returns the strict parse when it passes", () => {
    const raw = { issues: [issue({ fix: [{ op: "removeEdge", edgeId: "e1" }], fixRationale: "r" })] };
    expect(parseAiCritique(raw)).toEqual(raw);
  });

  it("falls back to a lenient parse when only a fix is off-schema; guard nulls that fix and keeps the rest", () => {
    const good = { op: "updateNodeData", field: "replicas", nodeId: "db", value: 2 };
    const raw = {
      issues: [
        issue({ category: "security", nodeIds: ["gw"], fix: [{ op: "deleteEverything" }] as never, fixRationale: "why" }),
        issue({ category: "latency", nodeIds: ["db"], fix: [good] as never, fixRationale: "scale" }),
      ],
    };
    expect(AiCritiqueSchema.safeParse(raw).success).toBe(false);
    const parsed = parseAiCritique(raw);
    expect(parsed).not.toBeNull();
    const out = guardAiCritique(parsed!, gatewayToDb());
    expect(out.map((c) => c.fingerprint)).toEqual(["security:gw", "latency:db"]);
    expect(out[0].fix).toBeUndefined();
    expect(out[0].fixRationale).toBeUndefined();
    expect(out[1].fix).toEqual([good]);
    expect(out[1].fixRationale).toBe("scale");
  });

  it("is null when the lenient parse fails too", () => {
    for (const bad of [null, "x", { issues: "x" }, { issues: [{ ...issue(), extra: 1 }] }, { issues: [issue({ category: "nope" as never })] }]) {
      expect(parseAiCritique(bad)).toBeNull();
    }
  });
});
