import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { customKind } from "../domain/componentDefs";
import type { Shape } from "../domain/shapes";
import { getBoardMaps } from "./board";
import { getDefsMap, removeComponentDef, saveComponentDef } from "./componentDefs";
import { createFlowStore } from "./flowStore";
import { addNode, moveNode } from "./nodes";
import { docToTopology, loadTopology } from "./topology";
import { CAPTURE_TIMEOUT_MS, createBoardUndoManager, createGestureController, UNDO_TRACKED_ORIGINS } from "./undo";

describe("undo manager", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("merges rapid moves into one undo step", () => {
    const doc = new Y.Doc();
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const um = createBoardUndoManager(doc);
    um.stopCapturing();
    for (let i = 1; i <= 20; i++) moveNode(doc, id, { x: i, y: i });
    um.undo();
    expect(docToTopology(doc).nodes[0].position).toEqual({ x: 0, y: 0 });
  });

  it("undoes an import back to the pre-import board", () => {
    const doc = new Y.Doc();
    addNode(doc, { kind: "postgres", position: { x: 1, y: 1 } });
    const before = docToTopology(doc);
    const um = createBoardUndoManager(doc);
    um.stopCapturing();
    const other = new Y.Doc();
    addNode(other, { kind: "redis", position: { x: 9, y: 9 } });
    loadTopology(doc, docToTopology(other));
    expect(docToTopology(doc).nodes[0].kind).toBe("redis");
    um.undo();
    expect(docToTopology(doc)).toEqual(before);
  });

  it("does not undo changes from other origins", () => {
    const doc = new Y.Doc();
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const um = createBoardUndoManager(doc);
    um.stopCapturing();
    moveNode(doc, id, { x: 5, y: 5 }, "remote-test");
    um.undo();
    expect((getBoardMaps(doc).nodes.get(id) as Y.Map<unknown>).get("position")).toEqual({ x: 5, y: 5 });
  });

  it("merges moves spaced 300ms apart over >500ms into one step", () => {
    const doc = new Y.Doc();
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const um = createBoardUndoManager(doc);
    um.stopCapturing();
    for (let i = 1; i <= 4; i++) {
      moveNode(doc, id, { x: i, y: i });
      vi.advanceTimersByTime(300);
    }
    um.undo();
    expect(docToTopology(doc).nodes[0].position).toEqual({ x: 0, y: 0 });
  });

  it("does not mutate the shared tracked-origins set or cross-track managers", () => {
    const size = UNDO_TRACKED_ORIGINS.size;
    const doc = new Y.Doc();
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const a = createBoardUndoManager(doc);
    const b = createBoardUndoManager(doc);
    expect(UNDO_TRACKED_ORIGINS.size).toBe(size);
    a.stopCapturing();
    moveNode(doc, id, { x: 3, y: 3 });
    b.clear();
    a.undo();
    expect(b.undoStack).toHaveLength(0);
  });
});

describe("undo of component definitions", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const RECT: Shape = { id: "s1", type: "rect", seed: 1, stroke: "ink", width: "thin", x: 1, y: 1, w: 9, h: 9, fill: false };
  const ARROW: Shape = { id: "s2", type: "arrow", seed: 2, stroke: "red", width: "bold", x1: 0, y1: 0, x2: 50, y2: 50 };

  function setupDefWithInstances() {
    const doc = new Y.Doc();
    const r = saveComponentDef(doc, { name: "Ledger", description: "", actsLike: "database", drawing: [RECT] });
    if (!r.ok) throw new Error(r.error);
    const ids = [0, 1, 2].map((i) => addNode(doc, { kind: customKind(r.id), position: { x: i, y: 0 } }));
    const um = createBoardUndoManager(doc);
    um.stopCapturing();
    return { doc, defId: r.id, ids, um };
  }

  it("editing a def is one undo step that restores name, actsLike and drawing for every instance", () => {
    const { doc, defId, ids, um } = setupDefWithInstances();
    const store = createFlowStore(doc);
    store.subscribe(() => {});
    expect(saveComponentDef(doc, { id: defId, name: "Ledger v2", description: "", actsLike: "cache", drawing: [ARROW] }).ok).toBe(true);
    const edited = store.getSnapshot().nodes;
    expect(edited.every((n) => n.data.name === "Ledger v2" && n.data.role === "cache")).toBe(true);

    um.undo();
    expect(getDefsMap(doc).get(defId)).toEqual({ id: defId, name: "Ledger", description: "", actsLike: "database", drawing: [RECT] });
    const nodes = store.getSnapshot().nodes;
    expect(nodes.map((n) => n.id).sort()).toEqual([...ids].sort());
    for (const n of nodes) {
      expect(n.data).toMatchObject({ name: "Ledger", role: "database", visual: { type: "drawing", shapes: [RECT] } });
    }
    expect(docToTopology(doc).nodes.every((n) => n.role === "database")).toBe(true);
  });

  it("removeComponentDef then undo restores the def and the instance kinds", () => {
    const { doc, defId, ids, um } = setupDefWithInstances();
    const before = docToTopology(doc);
    expect(removeComponentDef(doc, defId)).toBe(3);
    um.undo();
    expect(docToTopology(doc)).toEqual(before);
    for (const id of ids) expect((getBoardMaps(doc).nodes.get(id) as Y.Map<unknown>).get("kind")).toBe(customKind(defId));
  });
});

describe("gesture controller", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a continuous gesture with a >500ms pause is one undo step", () => {
    const doc = new Y.Doc();
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    const um = createBoardUndoManager(doc);
    const g = createGestureController(um);
    vi.advanceTimersByTime(1000);
    g.beginContinuousGesture();
    for (let i = 1; i <= 5; i++) moveNode(doc, id, { x: i, y: i });
    vi.advanceTimersByTime(1000);
    for (let i = 6; i <= 10; i++) moveNode(doc, id, { x: i, y: i });
    g.endContinuousGesture();
    expect(um.captureTimeout).toBe(500);
    // The next edit starts a new step.
    moveNode(doc, id, { x: 99, y: 99 });
    um.undo();
    expect(docToTopology(doc).nodes[0].position).toEqual({ x: 10, y: 10 });
    um.undo();
    expect(docToTopology(doc).nodes[0].position).toEqual({ x: 0, y: 0 });
    expect(docToTopology(doc).nodes).toHaveLength(1);
  });

  it("a gesture does not merge into the preceding edit", () => {
    const doc = new Y.Doc();
    const um = createBoardUndoManager(doc);
    const g = createGestureController(um);
    const id = addNode(doc, { kind: "postgres", position: { x: 0, y: 0 } });
    g.beginContinuousGesture();
    moveNode(doc, id, { x: 5, y: 5 });
    g.endContinuousGesture();
    um.undo();
    expect(docToTopology(doc).nodes).toHaveLength(1);
    expect(docToTopology(doc).nodes[0].position).toEqual({ x: 0, y: 0 });
  });

  it("flushes pending writes before every step boundary, even with a null manager", () => {
    const flush = vi.fn();
    for (const um of [createBoardUndoManager(new Y.Doc()), null]) {
      const g = createGestureController(um, flush);
      g.endGesture();
      g.beginContinuousGesture();
      g.endContinuousGesture();
      um?.destroy();
    }
    expect(flush).toHaveBeenCalledTimes(6);
  });

  it("endGesture after an unfinished continuous gesture restores the capture timeout", () => {
    const um = createBoardUndoManager(new Y.Doc());
    const g = createGestureController(um);
    g.beginContinuousGesture();
    g.endGesture(); // the drag was aborted: no endContinuousGesture
    expect(um.captureTimeout).toBe(CAPTURE_TIMEOUT_MS);
  });

  it("a new controller on a manager left mid-gesture starts with the normal capture timeout", () => {
    const um = createBoardUndoManager(new Y.Doc());
    createGestureController(um).beginContinuousGesture();
    createGestureController(um);
    expect(um.captureTimeout).toBe(CAPTURE_TIMEOUT_MS);
  });

  it("disposing a controller mid-gesture (unmount / manager destroy) leaves no suspended timeout", () => {
    const um = createBoardUndoManager(new Y.Doc());
    const g = createGestureController(um);
    g.beginContinuousGesture();
    g.dispose();
    um.destroy();
    expect(um.captureTimeout).toBe(CAPTURE_TIMEOUT_MS);
  });

  it("works with a null manager", () => {
    const g = createGestureController(null);
    expect(() => {
      g.endGesture();
      g.beginContinuousGesture();
      g.endContinuousGesture();
    }).not.toThrow();
  });
});
