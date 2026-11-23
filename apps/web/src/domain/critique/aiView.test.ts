import { describe, expect, it } from "vitest";
import { toAiView } from "./aiView";
import { topo } from "./testing";

describe("toAiView", () => {
  it("strips drawings and attaches catalog/def descriptions and group labels", () => {
    const t = topo({
      defs: [
        {
          id: "d1",
          name: "Vitess",
          description: "Sharded MySQL",
          actsLike: "database",
          drawing: [{ id: "s1", seed: 1, stroke: "ink", width: "thin", type: "rect", x: 0, y: 0, w: 10, h: 10, fill: false }],
        },
      ],
      nodes: [
        { id: "g1", kind: "group", role: null, label: "Backend" },
        { id: "gw", kind: "apiGateway", role: "gateway", label: "Gateway", rps: 500, capacityRps: 1000, replicas: 2, notes: "edge" },
        { id: "v", kind: "custom:d1", role: "database", label: "Shards", parentId: "g1" },
        { id: "x", kind: "customDeleted", role: "other", label: "Ghost" },
        { id: "n1", kind: "note", role: null, label: "", text: "remember auth", parentId: "g1" },
      ],
      edges: [
        { id: "e1", source: "gw", target: "v", label: "reads" },
        { id: "e2", source: "v", target: "x", kind: "replication" },
      ],
    });
    const view = toAiView(t, "Shop");

    expect(view.title).toBe("Shop");
    expect(JSON.stringify(view)).not.toMatch(/drawing|position|"rect"/);
    expect(view.components).toEqual([
      {
        id: "gw",
        label: "Gateway",
        kind: "apiGateway",
        kindName: "API Gateway",
        role: "gateway",
        description: "Single entry point handling routing, auth and rate limiting.",
        rps: 500,
        capacityRps: 1000,
        replicas: 2,
        notes: "edge",
        group: null,
      },
      {
        id: "v",
        label: "Shards",
        kind: "custom:d1",
        kindName: "Vitess",
        role: "database",
        description: "Sharded MySQL",
        rps: null,
        capacityRps: null,
        replicas: 1,
        notes: "",
        group: "g1",
      },
      {
        id: "x",
        label: "Ghost",
        kind: "customDeleted",
        kindName: "Custom (deleted)",
        role: "other",
        description: "",
        rps: null,
        capacityRps: null,
        replicas: 1,
        notes: "",
        group: null,
      },
    ]);
    expect(view.connections).toEqual([
      { id: "e1", source: "gw", target: "v", kind: "traffic", label: "reads" },
      { id: "e2", source: "v", target: "x", kind: "replication" },
    ]);
    expect(view.notes).toEqual([{ id: "n1", text: "remember auth", group: "g1" }]);
    expect(view.groups).toEqual([{ id: "g1", label: "Backend" }]);
  });

  it("defaults the title", () => {
    expect(toAiView(topo({ nodes: [] })).title).toBe("Untitled board");
  });
});
