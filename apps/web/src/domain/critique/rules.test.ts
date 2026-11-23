import { describe, expect, it } from "vitest";
import type { Role } from "../roles";
import type { Topology, TopologyEdge, TopologyNode } from "../topology";
import { runRules } from "./rules";

type N = Partial<TopologyNode> & { id: string; kind: string; role: Role | null };
type E = Partial<TopologyEdge> & { id: string; source: string; target: string };

function topo(o: { nodes: N[]; edges?: E[]; defs?: Topology["componentDefs"] }): Topology {
  return {
    version: 1,
    nodes: o.nodes.map((n) => ({
      label: n.id,
      replicas: 1,
      rps: null,
      capacityRps: null,
      notes: "",
      parentId: null,
      position: { x: 0, y: 0 },
      ...n,
    })),
    edges: (o.edges ?? []).map((e) => ({ kind: "traffic" as const, ...e })),
    componentDefs: o.defs ?? [],
  };
}
const by = (t: Topology, c: string) => runRules(t).filter((f) => f.category === c);

describe("spof", () => {
  const base = (db: Partial<N> = {}) =>
    topo({
      nodes: [
        { id: "svc", kind: "service", role: "service", replicas: 2 },
        { id: "db", kind: "postgres", role: "database", label: "main-db", ...db },
      ],
      edges: [{ id: "e1", source: "svc", target: "db" }],
    });

  it("flags a database with inbound traffic and one replica (high) and proposes replica + replication edge", () => {
    expect(by(base(), "spof")).toEqual([
      expect.objectContaining({
        fingerprint: "spof:db",
        severity: "high",
        nodeIds: ["db"],
        edgeIds: [],
        title: "main-db is a single point of failure",
        fix: [
          { op: "addNode", ref: "replica", kind: "postgres", label: "main-db replica", near: "db" },
          { op: "addEdge", source: "db", target: "replica", kind: "replication" },
        ],
      }),
    ]);
  });

  it("is medium for service/cache/queue/stream and fixes service/queue/stream with replicas 2", () => {
    for (const [kind, role] of [
      ["service", "service"],
      ["kafka", "stream"],
      ["sqs", "queue"],
      ["redis", "cache"],
    ] as const) {
      const t = topo({
        nodes: [
          { id: "c", kind: "client", role: "client" },
          { id: "x", kind, role },
        ],
        edges: [{ id: "e", source: "c", target: "x" }],
      });
      const [f] = by(t, "spof");
      expect(f.severity).toBe("medium");
      if (role === "cache") expect(f.fix?.[0]).toMatchObject({ op: "addNode", kind: "redis" });
      else expect(f.fix).toEqual([{ op: "updateNodeData", nodeId: "x", field: "replicas", value: 2 }]);
    }
  });

  it("is not raised with replicas >= 2, no inbound traffic, or a same-role replication edge", () => {
    expect(by(base({ replicas: 2 }), "spof")).toEqual([]);
    expect(by(topo({ nodes: [{ id: "db", kind: "postgres", role: "database" }] }), "spof")).toEqual([]);
    for (const [source, target] of [
      ["db", "r"],
      ["r", "db"],
    ]) {
      const t = topo({
        nodes: [
          { id: "svc", kind: "service", role: "service", replicas: 2 },
          { id: "db", kind: "postgres", role: "database" },
          { id: "r", kind: "postgres", role: "database", replicas: 2 },
        ],
        edges: [
          { id: "e1", source: "svc", target: "db" },
          { id: "e2", source, target, kind: "replication" },
        ],
      });
      expect(by(t, "spof")).toEqual([]);
    }
  });

  it("applies to a custom component via actsLike", () => {
    const t = topo({
      nodes: [
        { id: "svc", kind: "service", role: "service", replicas: 2 },
        { id: "c", kind: "custom:mydb", role: "database" },
      ],
      edges: [{ id: "e1", source: "svc", target: "c" }],
      defs: [{ id: "mydb", name: "MyDb", description: "", actsLike: "database" } as never],
    });
    expect(by(t, "spof")).toHaveLength(1);
  });
});

describe("unbounded_traffic", () => {
  const t = (kind: "traffic" | "replication", srcKind = "apiGateway", srcRole: Role = "gateway") =>
    topo({
      nodes: [
        { id: "s", kind: srcKind, role: srcRole, replicas: 2 },
        { id: "d", kind: "postgres", role: "database", replicas: 2 },
      ],
      edges: [{ id: "e", source: "s", target: "d", kind }],
    });
  it("flags gateway and load balancer to database", () => {
    for (const [k, r] of [
      ["apiGateway", "gateway"],
      ["loadBalancer", "loadBalancer"],
    ] as const) {
      expect(by(t("traffic", k, r), "unbounded_traffic")).toEqual([
        expect.objectContaining({
          severity: "high",
          nodeIds: ["s", "d"],
          edgeIds: ["e"],
          fix: [{ op: "insertBetween", edgeId: "e", kind: "redis", label: "Cache" }],
        }),
      ]);
    }
  });
  it("ignores replication edges", () => {
    expect(by(t("replication"), "unbounded_traffic")).toEqual([]);
  });
});

describe("cycle", () => {
  const svc = (id: string): N => ({ id, kind: "service", role: "service", replicas: 2 });
  it("reports each SCC with internal edges, no fix; two cycles give two findings", () => {
    const t = topo({
      nodes: ["a", "b", "c", "d"].map(svc),
      edges: [
        { id: "1", source: "a", target: "b" },
        { id: "2", source: "b", target: "a" },
        { id: "3", source: "c", target: "d" },
        { id: "4", source: "d", target: "c" },
        { id: "5", source: "b", target: "c" },
      ],
    });
    const f = by(t, "cycle");
    expect(f).toHaveLength(2);
    expect(f[0]).toMatchObject({ fingerprint: "cycle:a,b", severity: "medium", edgeIds: ["1", "2"] });
    expect(f[0].fix).toBeUndefined();
    expect(f[0].fixRationale).toBeUndefined();
    expect(f[0].title).toBe("Cyclic dependency between 2 components");
    expect(f[1].edgeIds).toEqual(["3", "4"]);
  });
  it("reports self-loops", () => {
    const t = topo({ nodes: [svc("a")], edges: [{ id: "1", source: "a", target: "a" }] });
    const t2 = topo({ nodes: [{ ...svc("a"), label: "Orders" }], edges: [{ id: "1", source: "a", target: "a" }] });
    expect(by(t, "cycle")).toEqual([expect.objectContaining({ nodeIds: ["a"], edgeIds: ["1"] })]);
    expect(by(t2, "cycle")[0].title).toBe("Orders depends on itself");
  });
  it("excludes clients from loops", () => {
    const t = topo({
      nodes: [svc("a"), { id: "c", kind: "client", role: "client" }],
      edges: [
        { id: "1", source: "a", target: "c" },
        { id: "2", source: "c", target: "a" },
      ],
    });
    expect(by(t, "cycle")).toEqual([]);
  });
});

describe("over_capacity", () => {
  const run = (rps: number | null, capacityRps: number | null, replicas = 1) =>
    by(topo({ nodes: [{ id: "s", kind: "service", role: "service", rps, capacityRps, replicas }] }), "over_capacity");
  it("flags high with a replicas fix", () => {
    const [f] = run(1200, 1000);
    expect(f).toMatchObject({
      severity: "high",
      title: "s is over capacity",
      fix: [{ op: "updateNodeData", nodeId: "s", field: "replicas", value: 2 }],
    });
    expect(f.detail).toContain("1200 rps vs 1000 capacity × 1 replica");
  });
  it("thresholds", () => {
    expect(run(900, 1000)[0]).toMatchObject({ severity: "low", title: "s is near capacity" });
    expect(run(800, 1000)).toEqual([]);
    expect(run(1000, 0)).toEqual([]);
    expect(run(1000, null)).toEqual([]);
  });
  it("sizes replicas for 70% and caps at 100", () => {
    expect(run(3000, 1000, 2)[0].fix).toEqual([{ op: "updateNodeData", nodeId: "s", field: "replicas", value: 5 }]);
    expect(run(1e9, 1000, 2)[0].fix).toEqual([{ op: "updateNodeData", nodeId: "s", field: "replicas", value: 100 }]);
  });
});

describe("never flagged", () => {
  it("skips notes, groups, clients, externals and other", () => {
    const kinds: [string, Role | null][] = [
      ["note", null],
      ["group", null],
      ["client", "client"],
      ["stripe", "external"],
      ["x", "other"],
    ];
    const nodes: N[] = kinds.map(([kind, role], i) => ({ id: `n${i}`, kind, role, rps: 5000, capacityRps: 10 }));
    const edges: E[] = nodes.map((n) => ({ id: `e-${n.id}`, source: "src", target: n.id }));
    const t = topo({ nodes: [{ id: "src", kind: "client", role: "client" }, ...nodes], edges });
    expect(runRules(t)).toEqual([]);
  });
});
