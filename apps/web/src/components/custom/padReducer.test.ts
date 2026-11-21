import { describe, expect, it } from "vitest";
import { DrawingSchema, MAX_SHAPES, type Shape } from "@/domain/shapes";
import { initialPadState, padReducer, type PadAction, type PadState } from "./padReducer";

const run = (state: PadState, ...actions: PadAction[]) => actions.reduce(padReducer, state);

function drawRect(state: PadState, from: [number, number], to: [number, number]): PadState {
  return run(
    padReducer(state, { type: "setTool", tool: "rect" }),
    { type: "begin", point: { x: from[0], y: from[1] } },
    { type: "drag", point: { x: to[0], y: to[1] } },
    { type: "end" },
  );
}

const rect = (s: PadState, i = 0) => s.shapes[i] as Extract<Shape, { type: "rect" }>;

describe("padReducer", () => {
  it("draws a rect from begin/drag/end", () => {
    const s = drawRect(initialPadState(), [10, 10], [40, 30]);
    expect(s.shapes).toHaveLength(1);
    expect(rect(s)).toMatchObject({ type: "rect", x: 10, y: 10, w: 30, h: 20 });
    expect(Number.isInteger(rect(s).seed)).toBe(true);
    expect(rect(s).seed).toBeGreaterThanOrEqual(0);
    expect(DrawingSchema.safeParse(s.shapes).success).toBe(true);
  });

  it("normalises a rect dragged up-left", () => {
    const s = drawRect(initialPadState(), [40, 30], [10, 10]);
    expect(rect(s)).toMatchObject({ x: 10, y: 10, w: 30, h: 20 });
  });

  it("clamps points into the 0-100 box", () => {
    const s = drawRect(initialPadState(), [-20, 50], [140, 120]);
    expect(rect(s)).toMatchObject({ x: 0, y: 50, w: 100, h: 50 });
  });

  it("draws a pen stroke with one point per begin/drag", () => {
    let s = run(initialPadState(), { type: "setTool", tool: "pen" }, { type: "begin", point: { x: 10, y: 10 } });
    for (let i = 1; i <= 5; i++) s = padReducer(s, { type: "drag", point: { x: 10 + i * 5, y: 10 + i * 3 } });
    s = padReducer(s, { type: "end" });
    expect(s.shapes).toHaveLength(1);
    const pen = s.shapes[0] as Extract<Shape, { type: "pen" }>;
    expect(pen.type).toBe("pen");
    expect(pen.points).toHaveLength(6);
    expect(DrawingSchema.safeParse(s.shapes).success).toBe(true);
  });

  it("discards a zero-size rect", () => {
    const s = run(
      initialPadState(),
      { type: "setTool", tool: "rect" },
      { type: "begin", point: { x: 20, y: 20 } },
      { type: "end" },
    );
    expect(s.shapes).toHaveLength(0);
    expect(s.past).toHaveLength(0);
  });

  it("undo removes the last shape and redo restores it", () => {
    const s1 = drawRect(drawRect(initialPadState(), [10, 10], [40, 30]), [50, 50], [70, 80]);
    const undone = padReducer(s1, { type: "undo" });
    expect(undone.shapes).toHaveLength(1);
    expect(undone.shapes[0]).toEqual(s1.shapes[0]);
    const redone = padReducer(undone, { type: "redo" });
    expect(redone.shapes).toEqual(s1.shapes);
    // A new edit clears the redo stack.
    const branched = drawRect(undone, [0, 0], [5, 5]);
    expect(branched.future).toHaveLength(0);
  });

  it("moveSelected clamps the shape inside 0-100", () => {
    let s = drawRect(initialPadState(), [10, 10], [40, 30]);
    s = padReducer(s, { type: "select", id: s.shapes[0].id });
    s = padReducer(s, { type: "moveSelected", dx: 500, dy: -500 });
    expect(rect(s)).toMatchObject({ x: 70, y: 0, w: 30, h: 20 });
    expect(DrawingSchema.safeParse(s.shapes).success).toBe(true);
  });

  it("select tool: begin on a shape selects it and dragging moves it as one undo step", () => {
    let s = drawRect(initialPadState(), [10, 10], [40, 30]);
    const pastBefore = s.past.length;
    s = run(
      s,
      { type: "setTool", tool: "select" },
      { type: "begin", point: { x: 20, y: 20 } },
      { type: "drag", point: { x: 25, y: 22 } },
      { type: "drag", point: { x: 30, y: 25 } },
      { type: "end" },
    );
    expect(s.selectedId).toBe(s.shapes[0].id);
    expect(rect(s)).toMatchObject({ x: 20, y: 15, w: 30, h: 20 });
    expect(s.past).toHaveLength(pastBefore + 1);
    // Clicking empty space deselects.
    s = run(s, { type: "begin", point: { x: 90, y: 90 } }, { type: "end" });
    expect(s.selectedId).toBeNull();
  });

  it("resizeSelected keeps the opposite corner fixed", () => {
    let s = drawRect(initialPadState(), [10, 10], [40, 30]);
    s = padReducer(s, { type: "select", id: s.shapes[0].id });
    s = padReducer(s, { type: "resizeSelected", handle: "se", point: { x: 60, y: 70 } });
    expect(rect(s)).toMatchObject({ x: 10, y: 10, w: 50, h: 60 });
    s = padReducer(s, { type: "resizeSelected", handle: "nw", point: { x: 0, y: 0 } });
    expect(rect(s)).toMatchObject({ x: 0, y: 0, w: 60, h: 70 });
  });

  it("deleteSelected removes the selected shape and is undoable", () => {
    let s = drawRect(initialPadState(), [10, 10], [40, 30]);
    s = padReducer(s, { type: "select", id: s.shapes[0].id });
    s = padReducer(s, { type: "deleteSelected" });
    expect(s.shapes).toHaveLength(0);
    expect(s.selectedId).toBeNull();
    expect(padReducer(s, { type: "undo" }).shapes).toHaveLength(1);
  });

  it("addText adds a text shape (trimmed, max 40 chars) and ignores blank text", () => {
    let s = padReducer(initialPadState(), { type: "addText", point: { x: 20, y: 50 }, text: "  hello  " });
    expect(s.shapes[0]).toMatchObject({ type: "text", text: "hello" });
    s = padReducer(s, { type: "addText", point: { x: 20, y: 50 }, text: "x".repeat(60) });
    expect((s.shapes[1] as Extract<Shape, { type: "text" }>).text).toHaveLength(40);
    expect(padReducer(s, { type: "addText", point: { x: 1, y: 1 }, text: "   " }).shapes).toHaveLength(2);
    expect(DrawingSchema.safeParse(s.shapes).success).toBe(true);
  });

  it("clear empties the pad and is undoable", () => {
    const s = padReducer(drawRect(initialPadState(), [10, 10], [40, 30]), { type: "clear" });
    expect(s.shapes).toHaveLength(0);
    expect(padReducer(s, { type: "undo" }).shapes).toHaveLength(1);
  });

  it("past the 200-shape limit, end ignores the new shape and flags limitReached", () => {
    let s = initialPadState();
    for (let i = 0; i < MAX_SHAPES; i++) s = drawRect(s, [1, 1], [5, 5]);
    expect(s.shapes).toHaveLength(MAX_SHAPES);
    expect(s.limitReached).toBe(false);
    s = drawRect(s, [10, 10], [20, 20]);
    expect(s.shapes).toHaveLength(MAX_SHAPES);
    expect(s.limitReached).toBe(true);
    s = padReducer(s, { type: "undo" });
    expect(s.limitReached).toBe(false);
  });

  it("setStyle applies to new shapes and restyles the selected shape", () => {
    let s = padReducer(initialPadState(), { type: "setStyle", stroke: "blue", width: "bold", fill: true });
    s = drawRect(s, [10, 10], [40, 30]);
    expect(rect(s)).toMatchObject({ stroke: "blue", width: "bold", fill: true });
    s = run(s, { type: "select", id: s.shapes[0].id }, { type: "setStyle", stroke: "red" });
    expect(rect(s).stroke).toBe("red");
  });

  it("setStyle commits no undo step when the selected shape does not change", () => {
    let s = drawRect(initialPadState(), [10, 10], [40, 30]);
    s = padReducer(s, { type: "select", id: s.shapes[0].id });
    const past = s.past.length;
    s = padReducer(s, { type: "setStyle", stroke: rect(s).stroke });
    s = padReducer(s, { type: "setStyle", width: rect(s).width, fill: rect(s).fill });
    expect(s.past).toHaveLength(past);
    // Fill on a line is not applicable, so it is not a change either.
    s = run(s, { type: "setTool", tool: "line" }, { type: "begin", point: { x: 50, y: 50 } }, { type: "drag", point: { x: 90, y: 90 } }, { type: "end" });
    s = run(s, { type: "setTool", tool: "select" }, { type: "select", id: s.shapes[1].id });
    const pastLine = s.past.length;
    s = padReducer(s, { type: "setStyle", fill: !s.fill });
    expect(s.past).toHaveLength(pastLine);
    expect(s.fill).toBe(true); // the tool default still changes
  });

  it("initialPadState can start from existing shapes", () => {
    const s0 = drawRect(initialPadState(), [10, 10], [40, 30]);
    const s = initialPadState(s0.shapes);
    expect(s.shapes).toEqual(s0.shapes);
    expect(s.past).toHaveLength(0);
  });
});
