import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { CUSTOM_DELETED_KIND, customKind } from "../domain/componentDefs";
import type { Shape } from "../domain/shapes";
import { parseTopology } from "../domain/topology";
import {
  countInstances,
  duplicateComponentDef,
  getDefsMap,
  removeComponentDef,
  saveComponentDef,
} from "./componentDefs";
import { addNode, updateNodeData } from "./nodes";
import { docToTopology } from "./topology";

const RECT: Shape = { id: "s1", type: "rect", seed: 1, stroke: "ink", width: "thin", x: 10, y: 10, w: 50, h: 40, fill: false };

function save(doc: Y.Doc, input: Parameters<typeof saveComponentDef>[1]): string {
  const r = saveComponentDef(doc, input);
  if (!r.ok) throw new Error(r.error);
  return r.id;
}

describe("component definitions", () => {
  it("saveComponentDef creates a def, then replaces it whole on edit", () => {
    const doc = new Y.Doc();
    const id = save(doc, { name: "Ledger", description: "money", actsLike: "database", drawing: [RECT] });
    expect(getDefsMap(doc).get(id)).toEqual({ id, name: "Ledger", description: "money", actsLike: "database", drawing: [RECT] });

    const r = saveComponentDef(doc, { id, name: "Ledger v2", description: "", actsLike: "cache", drawing: [] });
    expect(r).toEqual({ ok: true, id });
    expect(getDefsMap(doc).size).toBe(1);
    expect(getDefsMap(doc).get(id)).toEqual({ id, name: "Ledger v2", description: "", actsLike: "cache", drawing: [] });
  });

  it("saveComponentDef applies schema defaults and trims the name", () => {
    const doc = new Y.Doc();
    const id = save(doc, { name: "  Thing  ", drawing: [] } as unknown as Parameters<typeof saveComponentDef>[1]);
    expect(getDefsMap(doc).get(id)).toEqual({ id, name: "Thing", description: "", actsLike: "other", drawing: [] });
  });

  it("an invalid def gives {ok:false} and leaves the doc unchanged", () => {
    const doc = new Y.Doc();
    const id = save(doc, { name: "Ledger", description: "", actsLike: "database", drawing: [] });
    const sv = Y.encodeStateVector(doc);
    for (const name of ["", "   ", "x".repeat(61)]) {
      const r = saveComponentDef(doc, { id, name, description: "", actsLike: "database", drawing: [] });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/^name: /);
    }
    expect(saveComponentDef(doc, { name: "", description: "", actsLike: "other", drawing: [] }).ok).toBe(false);
    expect(Y.encodeStateVector(doc)).toEqual(sv);
    expect(getDefsMap(doc).get(id)!.name).toBe("Ledger");
  });

  it("duplicateComponentDef keeps ' copy' on long names, so the copy never equals the original", () => {
    const doc = new Y.Doc();
    const copyNameOf = (name: string) => {
      const copy = duplicateComponentDef(doc, save(doc, { name, description: "", actsLike: "other", drawing: [] }))!;
      return getDefsMap(doc).get(copy)!.name;
    };
    for (const name of ["x".repeat(60), `${"x".repeat(54)} ${"z".repeat(5)}`, "y".repeat(57)]) {
      const copyName = copyNameOf(name);
      expect(copyName).not.toBe(name);
      expect(copyName.endsWith(" copy")).toBe(true);
      expect(copyName.length).toBeLessThanOrEqual(60);
    }
    expect(copyNameOf("x".repeat(60))).toBe(`${"x".repeat(55)} copy`);
    // A space left at the cut is trimmed rather than doubled.
    expect(copyNameOf(`${"x".repeat(54)} ${"z".repeat(5)}`)).toBe(`${"x".repeat(54)} copy`);
  });

  it("duplicateComponentDef creates '<name> copy' with a new id, truncated to 60 chars", () => {
    const doc = new Y.Doc();
    const id = save(doc, { name: "Ledger", description: "d", actsLike: "queue", drawing: [RECT] });
    const copy = duplicateComponentDef(doc, id)!;
    expect(copy).not.toBeNull();
    expect(copy).not.toBe(id);
    expect(getDefsMap(doc).get(copy)).toEqual({ id: copy, name: "Ledger copy", description: "d", actsLike: "queue", drawing: [RECT] });

    const long = save(doc, { name: "y".repeat(58), description: "", actsLike: "other", drawing: [] });
    const longCopy = duplicateComponentDef(doc, long)!;
    expect(getDefsMap(doc).get(longCopy)!.name).toBe(`${"y".repeat(55)} copy`);
    expect(duplicateComponentDef(doc, "missing")).toBeNull();
  });

  it("removeComponentDef converts every instance to customDeleted, keeping label/data/position", () => {
    const doc = new Y.Doc();
    const id = save(doc, { name: "Ledger", description: "", actsLike: "database", drawing: [RECT] });
    const other = save(doc, { name: "Other", description: "", actsLike: "cache", drawing: [] });
    const a = addNode(doc, { kind: customKind(id), position: { x: 1, y: 2 } });
    const b = addNode(doc, { kind: customKind(id), position: { x: 3, y: 4 }, label: "ledger-b" });
    const c = addNode(doc, { kind: customKind(other), position: { x: 0, y: 0 } });
    updateNodeData(doc, a, "rps", 42);
    expect(countInstances(doc, id)).toBe(2);

    expect(removeComponentDef(doc, id)).toBe(2);
    expect(getDefsMap(doc).has(id)).toBe(false);
    expect(countInstances(doc, id)).toBe(0);
    const t = docToTopology(doc);
    expect(parseTopology(t).ok).toBe(true);
    const byId = new Map(t.nodes.map((n) => [n.id, n]));
    expect(byId.get(a)).toMatchObject({ kind: CUSTOM_DELETED_KIND, role: "other", label: "Ledger", rps: 42, position: { x: 1, y: 2 } });
    expect(byId.get(b)).toMatchObject({ kind: CUSTOM_DELETED_KIND, label: "ledger-b", position: { x: 3, y: 4 } });
    expect(byId.get(c)!.kind).toBe(customKind(other));
    expect(t.componentDefs.map((d) => d.id)).toEqual([other]);
  });

  it("removeComponentDef is one transaction and a no-op for an unknown id", () => {
    const doc = new Y.Doc();
    const id = save(doc, { name: "Ledger", description: "", actsLike: "database", drawing: [] });
    addNode(doc, { kind: customKind(id), position: { x: 0, y: 0 } });
    addNode(doc, { kind: customKind(id), position: { x: 0, y: 0 } });
    let updates = 0;
    doc.on("update", () => updates++);
    removeComponentDef(doc, id);
    expect(updates).toBe(1);
    expect(removeComponentDef(doc, "nope")).toBe(0);
    expect(updates).toBe(1);
  });

  it("saveComponentDef with an id deleted earlier creates a new def instead of throwing", () => {
    const doc = new Y.Doc();
    const id = save(doc, { name: "Ledger", description: "", actsLike: "database", drawing: [] });
    removeComponentDef(doc, id);
    const r = saveComponentDef(doc, { id, name: "Ledger edited", description: "", actsLike: "database", drawing: [] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.id).not.toBe(id);
    expect([...getDefsMap(doc).keys()]).toEqual([r.id]);
    expect(getDefsMap(doc).get(r.id)!.name).toBe("Ledger edited");
  });

  it("getDefsMap is a snapshot, not a live view", () => {
    const doc = new Y.Doc();
    const snap = getDefsMap(doc);
    save(doc, { name: "Ledger", description: "", actsLike: "database", drawing: [] });
    expect(snap.size).toBe(0);
    expect(getDefsMap(doc).size).toBe(1);
  });
});
