import { describe, expect, it } from "vitest";
import type { Shape } from "@/domain/shapes";
import { renderShapes } from "./render";

const palette = { ink: "#111", slate: "#222", red: "#333", amber: "#444", green: "#555", blue: "#666" };
const base = { seed: 7, stroke: "ink" as const, width: "thin" as const };
const box = { x: 10, y: 10, w: 50, h: 40, fill: false };

describe("renderShapes", () => {
  it("is deterministic", () => {
    const shapes: Shape[] = [
      { ...base, id: "a", type: "rect", ...box },
      { ...base, id: "b", type: "pen", points: [[1, 1], [20, 30], [40, 10]] },
    ];
    expect(renderShapes(shapes, palette)).toEqual(renderShapes(shapes, palette));
  });

  it.each([0, 5])("is deterministic for every shape type with seed %i", (seed) => {
    const b = { ...base, seed };
    const shapes: Shape[] = [
      { ...b, id: "r", type: "rect", ...box, fill: true },
      { ...b, id: "e", type: "ellipse", ...box },
      { ...b, id: "d", type: "diamond", ...box },
      { ...b, id: "l", type: "line", x1: 5, y1: 5, x2: 70, y2: 40 },
      { ...b, id: "a", type: "arrow", x1: 5, y1: 5, x2: 70, y2: 40 },
    ];
    expect(renderShapes(shapes, palette)).toEqual(renderShapes(shapes, palette));
  });

  it.each(["rect", "ellipse", "diamond"] as const)("%s yields a path", (type) => {
    const r = renderShapes([{ ...base, id: "a", type, ...box }], palette);
    expect(r.paths.length).toBeGreaterThanOrEqual(1);
    expect(r.paths[0].stroke).toBe("#111");
  });

  it("fill gives a filled path", () => {
    const r = renderShapes([{ ...base, id: "a", type: "rect", ...box, fill: true, stroke: "red" }], palette);
    expect(r.paths.some((p) => p.fill === "#333")).toBe(true);
    const unfilled = renderShapes([{ ...base, id: "a", type: "rect", ...box }], palette);
    expect(unfilled.paths.every((p) => p.fill === null)).toBe(true);
  });

  it("pen with 3 points yields exactly one filled path", () => {
    const r = renderShapes([{ ...base, id: "p", type: "pen", stroke: "blue", points: [[1, 1], [20, 30], [40, 10]] }], palette);
    expect(r.paths).toHaveLength(1);
    expect(r.paths[0].fill).toBe("#666");
    expect(r.paths[0].d.startsWith("M")).toBe(true);
  });

  it("rect is one straight-edged path with sharp geometry", () => {
    const r = renderShapes([{ ...base, id: "a", type: "rect", ...box }], palette);
    expect(r.paths).toEqual([{ d: "M10,10H60V50H10Z", stroke: "#111", fill: null, strokeWidth: 1.5 }]);
  });

  it("ellipse is one path of two true arcs", () => {
    const r = renderShapes([{ ...base, id: "e", type: "ellipse", ...box }], palette);
    expect(r.paths).toEqual([{ d: "M10,30A25,20 0 1 0 60,30A25,20 0 1 0 10,30Z", stroke: "#111", fill: null, strokeWidth: 1.5 }]);
  });

  it("diamond is one closed polygon through the edge midpoints", () => {
    const r = renderShapes([{ ...base, id: "d", type: "diamond", ...box }], palette);
    expect(r.paths.map((p) => p.d)).toEqual(["M35,10L60,30L35,50L10,30Z"]);
  });

  it("line is a single straight segment", () => {
    const r = renderShapes([{ ...base, id: "l", type: "line", x1: 10, y1: 10, x2: 80, y2: 60 }], palette);
    expect(r.paths.map((p) => p.d)).toEqual(["M10,10L80,60"]);
  });

  it("arrow is a straight shaft plus one head that meets at the tip", () => {
    const r = renderShapes([{ ...base, id: "a", type: "arrow", x1: 10, y1: 50, x2: 90, y2: 50 }], palette);
    expect(r.paths).toHaveLength(2);
    expect(r.paths[0].d).toBe("M10,50L90,50");
    // Head: two points behind the tip, symmetric about the shaft, joined through the tip.
    const m = r.paths[1].d.match(/^M([\d.]+),([\d.]+)L90,50L([\d.]+),([\d.]+)$/);
    expect(m).not.toBeNull();
    const [ax, ay, bx, by] = m!.slice(1).map(Number);
    expect(ax).toBeCloseTo(bx);
    expect(ax).toBeLessThan(90);
    expect(ay + by).toBeCloseTo(100);
    expect(r.paths.every((p) => p.stroke === "#111" && p.fill === null)).toBe(true);
  });

  it("filled shapes are one path carrying both fill and stroke", () => {
    const r = renderShapes([{ ...base, id: "r", type: "rect", ...box, fill: true, stroke: "red" }], palette);
    expect(r.paths).toEqual([{ d: "M10,10H60V50H10Z", stroke: "#333", fill: "#333", strokeWidth: 1.5 }]);
  });

  it("bold width doubles the stroke", () => {
    const r = renderShapes([{ ...base, width: "bold", id: "a", type: "line", x1: 0, y1: 0, x2: 10, y2: 10 }], palette);
    expect(r.paths[0].strokeWidth).toBe(3);
  });

  it("preserves text verbatim and never puts it in a path", () => {
    const r = renderShapes([{ ...base, id: "t", type: "text", x: 5, y: 50, text: "<script>", size: 12 }], palette);
    expect(r.texts).toEqual([{ x: 5, y: 50, text: "<script>", size: 12, fill: "#111" }]);
    expect(r.paths.some((p) => p.d.includes("script"))).toBe(false);
  });

  it("renders 200 shapes quickly", () => {
    const shapes: Shape[] = Array.from({ length: 200 }, (_, i) => ({ ...base, id: `s${i}`, seed: i, type: "rect" as const, ...box }));
    const t = performance.now();
    renderShapes(shapes, palette);
    expect(performance.now() - t).toBeLessThan(200);
  });
});
