import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { getBoardMaps } from "./board";
import { addNode, moveNode } from "./nodes";
import { docToTopology, loadTopology } from "./topology";
import { createBoardUndoManager, UNDO_TRACKED_ORIGINS } from "./undo";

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
    expect(getBoardMaps(doc).nodes.get(id)!.get("position")).toEqual({ x: 5, y: 5 });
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
