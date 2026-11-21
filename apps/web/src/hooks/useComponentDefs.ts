import { useMemo, useSyncExternalStore } from "react";
import type * as Y from "yjs";
import { getBoardMaps } from "../doc/board";
import { getDefsMap } from "../doc/componentDefs";
import type { ComponentDef } from "../domain/componentDefs";

const EMPTY: ComponentDef[] = [];

type DefsStore = { subscribe: (cb: () => void) => () => void; getSnapshot: () => ComponentDef[] };

/**
 * A cached view of the board's component definitions, sorted by name. The Y.Map
 * observer is attached only while there are subscribers, and the snapshot is
 * rebuilt only after a change, so it is referentially stable in between.
 */
function createDefsStore(doc: Y.Doc): DefsStore {
  const map = getBoardMaps(doc).componentDefs;
  const listeners = new Set<() => void>();
  let snapshot: ComponentDef[] | null = null;
  // Only valid defs: a peer may have written anything. getDefsMap memoises per stored object.
  const read = () => [...getDefsMap(doc).values()].sort(byName);
  const onChange = () => {
    snapshot = null;
    listeners.forEach((l) => l());
  };
  return {
    subscribe(cb) {
      if (listeners.size === 0) {
        // Pick up changes made while unobserved, keeping the cached array if nothing changed.
        const fresh = read();
        if (!snapshot || !sameDefs(snapshot, fresh)) snapshot = fresh;
        map.observe(onChange);
      }
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
        if (listeners.size === 0) map.unobserve(onChange);
      };
    },
    getSnapshot() {
      snapshot ??= read();
      return snapshot;
    },
  };
}

// Stored defs are replaced whole on save, so reference equality per entry detects any change.
const sameDefs = (a: ComponentDef[], b: ComponentDef[]) => a.length === b.length && a.every((d, i) => d === b[i]);

const byName = (a: ComponentDef, b: ComponentDef) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** The board's custom component definitions (live from the Y.Doc), sorted by name. */
export function useComponentDefs(doc: Y.Doc): ComponentDef[] {
  const store = useMemo(() => createDefsStore(doc), [doc]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => EMPTY);
}
