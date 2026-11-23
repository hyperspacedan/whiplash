import { describe, expect, it } from "vitest";
import type { Topology, TopologyNode } from "../topology";
import { placeNode } from "./placement";

const node = (id: string, x: number, y: number, parentId: string | null = null, size: TopologyNode["size"] = null): TopologyNode => ({
  id,
  kind: "microservice",
  role: "service",
  label: id,
  rps: null,
  capacityRps: null,
  replicas: 1,
  notes: "",
  parentId,
  position: { x, y },
  size,
});
const topo = (nodes: TopologyNode[]): Topology => ({ version: 1, nodes, edges: [], componentDefs: [] });

describe("placeNode", () => {
  it("empty area → anchor+220", () => {
    expect(placeNode(topo([node("a", 100, 50)]), { x: 100, y: 50 }, null)).toEqual({ x: 320, y: 50 });
  });

  it("occupied → steps down 140", () => {
    const t = topo([node("a", 100, 50), node("b", 320, 50), node("c", 300, 200, null, { w: 100, h: 40 })]);
    // b blocks y=50; c (300..400, 200..240) blocks y=190 via the 16px margin; y=330 is free.
    expect(placeNode(t, { x: 100, y: 50 }, null)).toEqual({ x: 320, y: 330 });
  });

  it("gives up after 10 tries and returns the last candidate", () => {
    const t = topo([node("a", 0, 0), node("tall", 220, 0, null, { w: 180, h: 5000 })]);
    expect(placeNode(t, { x: 0, y: 0 }, null)).toEqual({ x: 220, y: 9 * 140 });
  });

  it("ignores nodes in other parents", () => {
    const t = topo([node("g", 0, 0), node("b", 320, 50, "g")]);
    expect(placeNode(t, { x: 100, y: 50 }, null)).toEqual({ x: 320, y: 50 });
    expect(placeNode(t, { x: 100, y: 50 }, "g")).toEqual({ x: 320, y: 190 });
  });

  it("respects the 16px margin", () => {
    // candidate box 320..500 x; a node starting at x=510 is within 16px.
    expect(placeNode(topo([node("b", 510, 50)]), { x: 100, y: 50 }, null)).toEqual({ x: 320, y: 190 });
    expect(placeNode(topo([node("b", 517, 50)]), { x: 100, y: 50 }, null)).toEqual({ x: 320, y: 50 });
  });
});
