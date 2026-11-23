import type * as Y from "yjs";
import { severityRank } from "../domain/critique/categories";
import type { CritiqueIssue } from "../domain/critique/issues";
import type { Topology } from "../domain/topology";
import { getBoardMaps } from "./board";
import { readIssues } from "./critiques";
import { docToTopology } from "./topology";

export type IssueFlag = "none" | "open" | "hover";
export type FlagKind = "node" | "edge";

/**
 * One cached view of a board's critique issues (design §3.2), shared by the panel and by every
 * node and edge that shows a flag. The hovered fingerprint and the last reconciled topology are
 * per-tab UI state: they never touch the doc.
 */
export type CritiqueStore = {
  subscribe(cb: () => void): () => void;
  /** Open first, then severity high → low, then oldest first; the same array until an issue changes. */
  getIssues(): CritiqueIssue[];
  /** `hover` when the hovered issue covers the id, else `open` when any open issue does. */
  getFlag(kind: FlagKind, id: string): IssueFlag;
  getHovered(): string | null;
  setHovered(fp: string | null): void;
  /** The topology from the reconciler's last run (cards validate their fixes against it). */
  getTopology(): Topology;
  setTopology(t: Topology): void;
  destroy(): void;
};

type View = {
  issues: CritiqueIssue[];
  byFingerprint: Map<string, CritiqueIssue>;
  openNodes: Set<string>;
  openEdges: Set<string>;
};

const statusRank = (i: CritiqueIssue) => (i.status === "open" ? 0 : 1);
const byPanelOrder = (a: CritiqueIssue, b: CritiqueIssue) =>
  statusRank(a) - statusRank(b) ||
  severityRank(b.severity) - severityRank(a.severity) ||
  a.createdAt - b.createdAt ||
  a.fingerprint.localeCompare(b.fingerprint);

function buildView(issues: CritiqueIssue[]): View {
  const openNodes = new Set<string>();
  const openEdges = new Set<string>();
  for (const i of issues) {
    if (i.status !== "open") continue;
    i.nodeIds.forEach((id) => openNodes.add(id));
    i.edgeIds.forEach((id) => openEdges.add(id));
  }
  return { issues, byFingerprint: new Map(issues.map((i) => [i.fingerprint, i])), openNodes, openEdges };
}

// readIssue memoises per stored object, so reference equality per entry detects any change.
const sameIssues = (a: CritiqueIssue[], b: CritiqueIssue[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Like the defs store: the Y.Map observer attaches on the first subscribe and detaches after the
 * last unsubscribe, so creating a store during render has no side effects. Only valid issues
 * (read through readIssues) are ever exposed.
 */
export function createCritiqueStore(doc: Y.Doc): CritiqueStore {
  const map = getBoardMaps(doc).critiques;
  const listeners = new Set<() => void>();
  let view: View | null = null;
  let observing = false;
  let hovered: string | null = null;
  let topology: Topology | null = null;

  const read = () => [...readIssues(doc).values()].sort(byPanelOrder);
  /** Refreshes the cached view from the doc, keeping it if no issue changed. */
  const refresh = () => {
    const fresh = read();
    if (!view || !sameIssues(view.issues, fresh)) view = buildView(fresh);
  };
  const current = (): View => {
    // Unobserved: nothing invalidates the cache, so re-check it (cheap: parses are memoised).
    if (!observing || !view) refresh();
    return view!;
  };
  const notify = () => listeners.forEach((l) => l());
  const onChange = () => {
    view = null;
    notify();
  };
  const detach = () => {
    if (observing) map.unobserve(onChange);
    observing = false;
  };

  return {
    subscribe(cb) {
      if (!observing) {
        refresh();
        map.observe(onChange);
        observing = true;
      }
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
        if (listeners.size === 0) detach();
      };
    },
    getIssues() {
      return current().issues;
    },
    getFlag(kind, id) {
      const v = current();
      const h = hovered === null ? undefined : v.byFingerprint.get(hovered);
      if (h && (kind === "node" ? h.nodeIds : h.edgeIds).includes(id)) return "hover";
      return (kind === "node" ? v.openNodes : v.openEdges).has(id) ? "open" : "none";
    },
    getHovered() {
      return hovered;
    },
    setHovered(fp) {
      if (fp === hovered) return;
      hovered = fp;
      notify();
    },
    getTopology() {
      topology ??= docToTopology(doc);
      return topology;
    },
    setTopology(t) {
      if (t === topology) return;
      topology = t;
      notify();
    },
    destroy() {
      listeners.clear();
      detach();
    },
  };
}
