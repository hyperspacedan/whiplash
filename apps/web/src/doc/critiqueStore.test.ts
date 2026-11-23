import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { CritiqueIssue } from "../domain/critique/issues";
import { getBoardMaps } from "./board";
import { createCritiqueStore } from "./critiqueStore";
import { setIssueStatus } from "./critiques";

const issue = (over: Partial<CritiqueIssue> = {}): CritiqueIssue => ({
  fingerprint: "spof:a",
  category: "spof",
  severity: "high",
  title: "t",
  detail: "d",
  nodeIds: ["a"],
  edgeIds: [],
  sources: ["rule"],
  status: "open",
  createdBy: { name: "Rules", color: "#64748b" },
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

function docWith(...issues: CritiqueIssue[]): Y.Doc {
  const doc = new Y.Doc();
  const { critiques } = getBoardMaps(doc);
  doc.transact(() => {
    for (const i of issues) critiques.set(i.fingerprint, i);
  }, "peer");
  return doc;
}

// Yjs keeps observer lists on each type's event handlers; reading them is the only direct way to assert "nothing attached".
const handlerCount = (doc: Y.Doc) => {
  const h = getBoardMaps(doc).critiques as unknown as { _dEH: { l: unknown[] }; _eH: { l: unknown[] } };
  return h._dEH.l.length + h._eH.l.length;
};

describe("critique store", () => {
  it("getIssues is stable until a change", () => {
    const doc = docWith(
      issue({ fingerprint: "spof:low", severity: "low", nodeIds: ["low"], createdAt: 1 }),
      issue({ fingerprint: "spof:closed", severity: "high", nodeIds: ["c"], status: "dismissed", createdAt: 0 }),
      issue({ fingerprint: "spof:late", severity: "high", nodeIds: ["late"], createdAt: 5 }),
      issue({ fingerprint: "spof:early", severity: "high", nodeIds: ["early"], createdAt: 2 }),
    );
    const store = createCritiqueStore(doc);
    const unsub = store.subscribe(() => {});
    const snap = store.getIssues();
    expect(snap.map((i) => i.fingerprint)).toEqual(["spof:early", "spof:late", "spof:low", "spof:closed"]);
    expect(store.getIssues()).toBe(snap);
    // UI-only changes keep the issue array.
    store.setHovered("spof:low");
    store.setTopology({ version: 1, nodes: [], edges: [], componentDefs: [] });
    expect(store.getIssues()).toBe(snap);
    setIssueStatus(doc, "spof:low", "dismissed");
    const next = store.getIssues();
    expect(next).not.toBe(snap);
    expect(next.map((i) => i.fingerprint)).toEqual(["spof:early", "spof:late", "spof:closed", "spof:low"]);
    unsub();
    store.destroy();
  });

  it("flags open issues on their nodes and edges; dismissed/resolved do not flag", () => {
    const doc = docWith(
      issue({ fingerprint: "unbounded_traffic:a,b", category: "unbounded_traffic", nodeIds: ["a", "b"], edgeIds: ["e1"] }),
      issue({ fingerprint: "spof:c", nodeIds: ["c"], edgeIds: ["e2"], status: "dismissed" }),
      issue({ fingerprint: "spof:d", nodeIds: ["d"], status: "resolved" }),
    );
    const store = createCritiqueStore(doc);
    const cb = vi.fn();
    const unsub = store.subscribe(cb);
    expect(store.getFlag("node", "a")).toBe("open");
    expect(store.getFlag("node", "b")).toBe("open");
    expect(store.getFlag("edge", "e1")).toBe("open");
    expect(store.getFlag("node", "e1")).toBe("none");
    expect(store.getFlag("node", "c")).toBe("none");
    expect(store.getFlag("edge", "e2")).toBe("none");
    expect(store.getFlag("node", "d")).toBe("none");
    expect(store.getFlag("node", "zzz")).toBe("none");
    setIssueStatus(doc, "unbounded_traffic:a,b", "dismissed");
    expect(cb).toHaveBeenCalled();
    expect(store.getFlag("node", "a")).toBe("none");
    expect(store.getFlag("edge", "e1")).toBe("none");
    setIssueStatus(doc, "spof:c", "open");
    expect(store.getFlag("node", "c")).toBe("open");
    unsub();
    store.destroy();
  });

  it("hover overrides", () => {
    const doc = docWith(
      issue({ fingerprint: "spof:a", nodeIds: ["a"] }),
      issue({ fingerprint: "spof:b", nodeIds: ["b"], edgeIds: ["e1"], status: "dismissed" }),
    );
    const store = createCritiqueStore(doc);
    const cb = vi.fn();
    const unsub = store.subscribe(cb);
    store.setHovered("spof:b");
    expect(cb).toHaveBeenCalledTimes(1);
    expect(store.getHovered()).toBe("spof:b");
    expect(store.getFlag("node", "b")).toBe("hover");
    expect(store.getFlag("edge", "e1")).toBe("hover");
    expect(store.getFlag("node", "a")).toBe("open");
    store.setHovered("spof:a");
    expect(store.getFlag("node", "a")).toBe("hover");
    expect(store.getFlag("node", "b")).toBe("none");
    store.setHovered("spof:a"); // unchanged: no notification
    expect(cb).toHaveBeenCalledTimes(2);
    store.setHovered(null);
    expect(store.getFlag("node", "a")).toBe("open");
    // A hovered fingerprint that is not stored highlights nothing.
    store.setHovered("spof:gone");
    expect(store.getFlag("node", "a")).toBe("open");
    unsub();
    store.destroy();
  });

  it("no observer before first subscribe", () => {
    const doc = docWith(issue());
    const store = createCritiqueStore(doc);
    expect(handlerCount(doc)).toBe(0);
    const s1 = store.getIssues();
    expect(s1.map((i) => i.fingerprint)).toEqual(["spof:a"]);
    expect(store.getIssues()).toBe(s1);
    expect(store.getFlag("node", "a")).toBe("open");
    // Unobserved changes are still picked up.
    setIssueStatus(doc, "spof:a", "dismissed");
    expect(store.getIssues()[0].status).toBe("dismissed");
    expect(store.getFlag("node", "a")).toBe("none");
    expect(handlerCount(doc)).toBe(0);
    const cb = vi.fn();
    const unsub = store.subscribe(cb);
    expect(handlerCount(doc)).toBe(1);
    setIssueStatus(doc, "spof:a", "open");
    expect(cb).toHaveBeenCalledTimes(1);
    unsub();
    expect(handlerCount(doc)).toBe(0);
    store.destroy();
  });

  it("getTopology defaults to the doc's topology and follows setTopology", () => {
    const doc = new Y.Doc();
    const store = createCritiqueStore(doc);
    const t0 = store.getTopology();
    expect(t0.nodes).toEqual([]);
    expect(store.getTopology()).toBe(t0);
    const cb = vi.fn();
    const unsub = store.subscribe(cb);
    const t1 = { version: 1 as const, nodes: [], edges: [], componentDefs: [] };
    store.setTopology(t1);
    expect(store.getTopology()).toBe(t1);
    expect(cb).toHaveBeenCalledTimes(1);
    unsub();
    store.destroy();
  });
});
