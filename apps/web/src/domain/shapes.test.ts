import { describe, expect, it } from "vitest";
import { DrawingSchema, drawingBytes, ShapeSchema, type Shape } from "./shapes";

const base = { id: "s1", seed: 1, stroke: "ink", width: "thin" };
const rect = { ...base, type: "rect", x: 10, y: 10, w: 20, h: 20, fill: false };

describe("ShapeSchema", () => {
  it.each([
    ["rect", rect],
    ["ellipse", { ...rect, type: "ellipse" }],
    ["diamond", { ...rect, type: "diamond", fill: true }],
    ["line", { ...base, type: "line", x1: 0, y1: 0, x2: 100, y2: 100 }],
    ["arrow", { ...base, type: "arrow", x1: 0, y1: 0, x2: 50, y2: 50 }],
    ["text", { ...base, type: "text", x: 5, y: 5, text: "hello", size: 12 }],
    ["pen", { ...base, type: "pen", points: [[0, 0], [10, 10]] }],
  ])("parses a valid %s", (_n, shape) => {
    expect(ShapeSchema.safeParse(shape).success).toBe(true);
  });

  it.each([
    ["x out of range", { ...rect, x: 101 }],
    ["w zero", { ...rect, w: 0 }],
    ["pen with one point", { ...base, type: "pen", points: [[0, 0]] }],
    ["text too long", { ...base, type: "text", x: 0, y: 0, text: "a".repeat(41), size: 12 }],
    ["fractional seed", { ...rect, seed: 1.5 }],
    ["seed 2**32-1", { ...rect, seed: 2 ** 32 - 1 }],
    ["seed 2**31-1 (seed+1 would wrap)", { ...rect, seed: 2 ** 31 - 1 }],
    ["unknown type", { ...base, type: "star" }],
    ["bad stroke", { ...rect, stroke: "pink" }],
  ])("rejects %s", (_n, shape) => {
    expect(ShapeSchema.safeParse(shape).success).toBe(false);
  });
});

describe("DrawingSchema", () => {
  it("rejects more than 200 shapes", () => {
    const r = DrawingSchema.safeParse(Array.from({ length: 201 }, (_, i) => ({ ...rect, id: `s${i}` })));
    expect(r.success).toBe(false);
  });
  it("rejects drawings over 20 KB", () => {
    const pen = (i: number) => ({
      ...base,
      id: `p${i}`,
      type: "pen",
      points: Array.from({ length: 120 }, (_, j) => [j % 100, (j * 7) % 100]),
    });
    const r = DrawingSchema.safeParse(Array.from({ length: 150 }, (_, i) => pen(i)));
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.message).join(" ")).toContain("20 KB");
  });
  it("drawingBytes is the UTF-8 length of the JSON, the measure the 20 KB limit uses", () => {
    expect(drawingBytes([])).toBe(2);
    const shapes = [{ ...rect, type: "text", x: 1, y: 1, text: "é", size: 12 }] as Shape[];
    expect(drawingBytes(shapes)).toBe(JSON.stringify(shapes).length + 1);
  });
  it("accepts the largest seed whose seed+1 stays positive", () => {
    expect(ShapeSchema.safeParse({ ...rect, seed: 2 ** 31 - 2 }).success).toBe(true);
  });
  it("accepts an empty drawing", () => {
    expect(DrawingSchema.safeParse([]).success).toBe(true);
  });
});
