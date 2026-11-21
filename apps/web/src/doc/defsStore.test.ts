import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { Shape } from "../domain/shapes";
import { getBoardMaps } from "./board";
import { removeComponentDef, saveComponentDef } from "./componentDefs";
import { createDefsStore } from "./defsStore";

const RECT: Shape = { id: "s1", type: "rect", seed: 1, stroke: "ink", width: "thin", x: 10, y: 10, w: 50, h: 40, fill: false };
const save = (doc: Y.Doc, name: string, id?: string) => {
  const r = saveComponentDef(doc, { id, name, description: "", actsLike: "database", drawing: [RECT] });
  if (!r.ok) throw new Error(r.error);
  return r.id;
};

describe("defs store", () => {
  it("lists valid defs sorted by name and hides invalid peer data", () => {
    const doc = new Y.Doc();
    save(doc, "Zebra");
    save(doc, "Alpha");
    const raw = getBoardMaps(doc).componentDefs as Y.Map<unknown>;
    doc.transact(() => {
      raw.set("bad", { id: "bad", name: 7 });
      raw.set("misfiled", { id: "other", name: "M", description: "", actsLike: "database", drawing: [RECT] });
    }, "peer");
    const store = createDefsStore(doc);
    expect(store.getSnapshot().map((d) => d.name)).toEqual(["Alpha", "Zebra"]);
    expect(store.getDef("bad")).toBeNull();
    expect(store.getDef("misfiled")).toBeNull();
  });

  it("keeps the snapshot and each def referentially stable until they change", () => {
    const doc = new Y.Doc();
    const a = save(doc, "A");
    const b = save(doc, "B");
    const store = createDefsStore(doc);
    const unsub = store.subscribe(() => {});
    const snap = store.getSnapshot();
    const defA = store.getDef(a);
    expect(store.getSnapshot()).toBe(snap);
    save(doc, "B2", b);
    expect(store.getSnapshot()).not.toBe(snap);
    expect(store.getDef(a)).toBe(defA);
    unsub();
  });

  it("notifies subscribers on add and remove, and getDef follows a deletion", () => {
    const doc = new Y.Doc();
    const id = save(doc, "A");
    const store = createDefsStore(doc);
    const cb = vi.fn();
    const unsub = store.subscribe(cb);
    expect(store.getDef(id)?.name).toBe("A");
    removeComponentDef(doc, id, "peer");
    expect(cb).toHaveBeenCalledTimes(1);
    expect(store.getDef(id)).toBeNull();
    expect(store.getSnapshot()).toEqual([]);
    unsub();
  });

  it("picks up changes made while unobserved", () => {
    const doc = new Y.Doc();
    const store = createDefsStore(doc);
    expect(store.getSnapshot()).toEqual([]);
    save(doc, "Late");
    const unsub = store.subscribe(() => {});
    expect(store.getSnapshot().map((d) => d.name)).toEqual(["Late"]);
    unsub();
  });

  it("destroy detaches the observer and drops listeners", () => {
    const doc = new Y.Doc();
    const store = createDefsStore(doc);
    const cb = vi.fn();
    store.subscribe(cb);
    store.destroy();
    save(doc, "After");
    expect(cb).not.toHaveBeenCalled();
  });
});
