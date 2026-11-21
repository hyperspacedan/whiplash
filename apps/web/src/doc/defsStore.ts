import type * as Y from "yjs";
import type { ComponentDef } from "../domain/componentDefs";
import { getBoardMaps } from "./board";
import { getDefsMap } from "./componentDefs";
import { validDefs } from "./guards";

/**
 * One cached view of a board's component definitions, shared by every
 * consumer of the board (palette, inspector, dialogs).
 */
export type DefsStore = {
  subscribe(cb: () => void): () => void;
  /** Valid defs sorted by name; the same array until a def changes. */
  getSnapshot(): ComponentDef[];
  /** One valid def, or null; the same object until that def is replaced or removed. */
  getDef(id: string): ComponentDef | null;
  destroy(): void;
};

/**
 * Like the flow store: the Y.Map observer attaches on the first subscribe and
 * detaches after the last unsubscribe, so creating a store during render has no
 * side effects. Only valid defs are ever exposed (a peer may write anything).
 */
export function createDefsStore(doc: Y.Doc): DefsStore {
  const map = getBoardMaps(doc).componentDefs as Y.Map<unknown>;
  const lookup = validDefs(map);
  const listeners = new Set<() => void>();
  let snapshot: ComponentDef[] | null = null;
  let observing = false;
  // getDefsMap memoises per stored object, so unchanged defs keep their identity.
  const read = () => [...getDefsMap(doc).values()].sort(byName);
  const onChange = () => {
    snapshot = null;
    listeners.forEach((l) => l());
  };
  const detach = () => {
    if (observing) map.unobserve(onChange);
    observing = false;
  };
  return {
    subscribe(cb) {
      if (!observing) {
        // Pick up changes made while unobserved, keeping the cached array if nothing changed.
        const fresh = read();
        if (!snapshot || !sameDefs(snapshot, fresh)) snapshot = fresh;
        map.observe(onChange);
        observing = true;
      }
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
        if (listeners.size === 0) detach();
      };
    },
    getSnapshot() {
      if (!observing) {
        // Unobserved: nothing invalidates the cache, so re-check it (cheap: parses are memoised).
        const fresh = read();
        if (!snapshot || !sameDefs(snapshot, fresh)) snapshot = fresh;
      }
      snapshot ??= read();
      return snapshot;
    },
    getDef(id) {
      return lookup.get(id) ?? null;
    },
    destroy() {
      listeners.clear();
      detach();
    },
  };
}

// Stored defs are replaced whole on save, so reference equality per entry detects any change.
const sameDefs = (a: ComponentDef[], b: ComponentDef[]) => a.length === b.length && a.every((d, i) => d === b[i]);

const byName = (a: ComponentDef, b: ComponentDef) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
