import type { Category, Severity } from "./categories";
import { fingerprint } from "./fingerprint";
import { patchLabel, type Patch } from "./patches";
import type { Role } from "../roles";
import type { Topology, TopologyEdge, TopologyNode } from "../topology";

export type RuleFinding = {
  fingerprint: string;
  category: Category;
  severity: Severity;
  title: string;
  detail: string;
  nodeIds: string[];
  edgeIds: string[];
  fix?: Patch[];
  fixRationale?: string;
};

const NEVER_FLAGGED: ReadonlySet<Role> = new Set<Role>(["client", "external", "other"]);
const SPOF_ROLES: ReadonlySet<Role> = new Set<Role>([
  "database",
  "cache",
  "queue",
  "stream",
  "loadBalancer",
  "gateway",
  "service",
]);
const HIGH_SPOF_ROLES: ReadonlySet<Role> = new Set<Role>(["database", "loadBalancer", "gateway"]);
const REPLICA_ROLES: ReadonlySet<Role> = new Set<Role>(["database", "cache"]);

function flaggable(n: TopologyNode): boolean {
  return n.role !== null && !NEVER_FLAGGED.has(n.role);
}

function finding(f: Omit<RuleFinding, "fingerprint">): RuleFinding {
  return { ...f, fingerprint: fingerprint(f.category, f.nodeIds) };
}

function spof(nodes: TopologyNode[], edges: TopologyEdge[]): RuleFinding[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: RuleFinding[] = [];
  for (const n of nodes) {
    if (n.role === null || !SPOF_ROLES.has(n.role) || n.replicas >= 2) continue;
    if (!edges.some((e) => e.kind === "traffic" && e.target === n.id)) continue;
    const replicated = edges.some((e) => {
      if (e.kind !== "replication") return false;
      const otherId = e.source === n.id ? e.target : e.target === n.id ? e.source : null;
      return otherId !== null && otherId !== n.id && byId.get(otherId)?.role === n.role;
    });
    if (replicated) continue;
    const replica = REPLICA_ROLES.has(n.role);
    const fix: Patch[] = replica
      ? [
          { op: "addNode", ref: "replica", kind: n.kind, label: patchLabel(n.label, " replica"), near: n.id },
          { op: "addEdge", source: n.id, target: "replica", kind: "replication" },
        ]
      : [{ op: "updateNodeData", nodeId: n.id, field: "replicas", value: 2 }];
    out.push(
      finding({
        category: "spof",
        severity: HIGH_SPOF_ROLES.has(n.role) ? "high" : "medium",
        title: `${n.label} is a single point of failure`,
        detail: `${n.label} receives traffic but runs as a single replica with no replication to another ${n.role}. If it goes down, everything that depends on it goes down too.`,
        nodeIds: [n.id],
        edgeIds: [],
        fix,
        fixRationale: replica
          ? `Add a replica of ${n.label} and replicate to it so a copy survives a failure.`
          : `Run ${n.label} with 2 replicas so one can fail without an outage.`,
      }),
    );
  }
  return out;
}

function unbounded(nodes: TopologyNode[], edges: TopologyEdge[]): RuleFinding[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const groups = new Map<string, { src: TopologyNode; db: TopologyNode; edges: TopologyEdge[] }>();
  for (const e of edges) {
    if (e.kind !== "traffic") continue;
    const src = byId.get(e.source);
    const db = byId.get(e.target);
    if (!src || !db || db.role !== "database") continue;
    if (src.role !== "gateway" && src.role !== "loadBalancer") continue;
    const key = `${src.id}\u0000${db.id}`;
    const g = groups.get(key) ?? { src, db, edges: [] };
    g.edges.push(e);
    groups.set(key, g);
  }
  return [...groups.values()].map(({ src, db, edges: es }) =>
    finding({
      category: "unbounded_traffic",
      severity: "high",
      title: `${src.label} sends traffic straight to ${db.label}`,
      detail: `Requests go from ${src.label} directly to ${db.label} with nothing absorbing repeat reads, so database load grows with every request.`,
      nodeIds: [src.id, db.id],
      edgeIds: es.map((e) => e.id),
      fix: es.map((e): Patch => ({ op: "insertBetween", edgeId: e.id, kind: "redis", label: "Cache" })),
      fixRationale: `Put a cache between ${src.label} and ${db.label} to absorb repeated reads.`,
    }),
  );
}

function cycles(nodes: TopologyNode[], edges: TopologyEdge[]): RuleFinding[] {
  const ids = new Set(nodes.filter(flaggable).map((n) => n.id));
  const label = new Map(nodes.map((n) => [n.id, n.label]));
  const tEdges = edges.filter((e) => e.kind === "traffic" && ids.has(e.source) && ids.has(e.target));
  const adj = new Map<string, string[]>();
  for (const id of ids) adj.set(id, []);
  for (const e of tEdges) adj.get(e.source)!.push(e.target);

  // Tarjan's SCC. Recursion depth is bounded by the node count of a hand-drawn board.
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];
  const visit = (v: string): void => {
    index.set(v, counter);
    low.set(v, counter++);
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v)!) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      sccs.push(comp);
    }
  };
  for (const id of ids) if (!index.has(id)) visit(id);

  const out: RuleFinding[] = [];
  for (const comp of sccs) {
    const set = new Set(comp);
    const internal = tEdges.filter((e) => set.has(e.source) && set.has(e.target));
    if (comp.length === 1 && internal.length === 0) continue;
    const nodeIds = [...comp].sort();
    const names = nodeIds.map((id) => label.get(id) ?? id).join(", ");
    out.push(
      finding({
        category: "cycle",
        severity: "medium",
        title:
          nodeIds.length === 1
            ? `${label.get(nodeIds[0]) ?? nodeIds[0]} depends on itself`
            : `Cyclic dependency between ${nodeIds.length} components`,
        detail: `Traffic loops back on itself through ${names}. Cycles can amplify load and make failures cascade.`,
        nodeIds,
        edgeIds: internal.map((e) => e.id),
      }),
    );
  }
  return out;
}

function overCapacity(nodes: TopologyNode[]): RuleFinding[] {
  const out: RuleFinding[] = [];
  for (const n of nodes) {
    if (!flaggable(n) || n.rps === null || n.capacityRps === null || n.capacityRps <= 0) continue;
    const ratio = n.rps / (n.capacityRps * n.replicas);
    if (ratio <= 0.8) continue;
    const high = ratio > 1;
    const target = Math.min(100, Math.ceil(n.rps / n.capacityRps / 0.7));
    const numbers = `${n.rps} rps vs ${n.capacityRps} capacity × ${n.replicas} replica${n.replicas === 1 ? "" : "s"}`;
    const f: Omit<RuleFinding, "fingerprint"> = {
      category: "over_capacity",
      severity: high ? "high" : "low",
      title: high ? `${n.label} is over capacity` : `${n.label} is near capacity`,
      detail: `${numbers}, which is ${Math.round(ratio * 100)}% utilisation. ${
        high ? "It cannot keep up with the expected load." : "There is little headroom for spikes."
      }`,
      nodeIds: [n.id],
      edgeIds: [],
    };
    if (target > n.replicas) {
      f.fix = [{ op: "updateNodeData", nodeId: n.id, field: "replicas", value: target }];
      f.fixRationale = `Raise ${n.label} to ${target} replicas to bring utilisation to about 70%.`;
    }
    out.push(finding(f));
  }
  return out;
}

export function runRules(topology: Topology): RuleFinding[] {
  const { nodes, edges } = topology;
  return [...spof(nodes, edges), ...unbounded(nodes, edges), ...cycles(nodes, edges), ...overCapacity(nodes)].sort(
    (a, b) => (a.fingerprint < b.fingerprint ? -1 : a.fingerprint > b.fingerprint ? 1 : 0),
  );
}
