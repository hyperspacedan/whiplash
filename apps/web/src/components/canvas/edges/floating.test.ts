import { Position } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { floatingAnchors } from "./floating";

const box = (x: number, y: number) => ({ x, y, width: 200, height: 60 });

describe("floatingAnchors", () => {
  it("routes bottom → top when the target is below", () => {
    const a = floatingAnchors(box(0, 0), box(40, 200));
    expect(a.sourcePosition).toBe(Position.Bottom);
    expect(a.targetPosition).toBe(Position.Top);
    expect([a.sourceX, a.sourceY, a.targetX, a.targetY]).toEqual([100, 60, 140, 200]);
  });

  it("routes right → left when the target is beside", () => {
    const a = floatingAnchors(box(0, 0), box(320, 30));
    expect(a.sourcePosition).toBe(Position.Right);
    expect(a.targetPosition).toBe(Position.Left);
  });

  it("handles reverse directions", () => {
    expect(floatingAnchors(box(0, 300), box(0, 0)).sourcePosition).toBe(Position.Top);
    expect(floatingAnchors(box(400, 0), box(0, 0)).sourcePosition).toBe(Position.Left);
  });
});
