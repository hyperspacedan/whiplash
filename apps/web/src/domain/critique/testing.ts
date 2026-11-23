import type { Role } from "../roles";
import type { Topology, TopologyEdge, TopologyNode } from "../topology";

export type TestNode = Partial<TopologyNode> & { id: string; kind: string; role: Role | null };
export type TestEdge = Partial<TopologyEdge> & { id: string; source: string; target: string };

/** Test helper: a Topology with sensible node and edge defaults. */
export function topo(o: { nodes: TestNode[]; edges?: TestEdge[]; defs?: Topology["componentDefs"] }): Topology {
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

/** gateway → postgres, the spec's e2e scenario. */
export function gatewayToDb(): Topology {
  return topo({
    nodes: [
      { id: "gw", kind: "apiGateway", role: "gateway", label: "Gateway" },
      { id: "db", kind: "postgres", role: "database", label: "Orders DB" },
    ],
    edges: [{ id: "e1", source: "gw", target: "db" }],
  });
}
