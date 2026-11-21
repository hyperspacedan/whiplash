import { useCallback, useSyncExternalStore } from "react";
import { useBoard } from "../components/editor/BoardContext";
import type { ComponentDef } from "../domain/componentDefs";

const EMPTY: ComponentDef[] = [];
const serverNull = () => null;
const serverEmpty = () => EMPTY;

/** The board's valid custom component definitions (live from the Y.Doc), sorted by name. */
export function useComponentDefs(): ComponentDef[] {
  const { defs } = useBoard();
  return useSyncExternalStore(defs.subscribe, defs.getSnapshot, serverEmpty);
}

/**
 * One definition, or null when `id` is null, unknown, deleted or invalid.
 * Re-renders only when that def's object identity changes.
 */
export function useComponentDef(id: string | null): ComponentDef | null {
  const { defs } = useBoard();
  const get = useCallback(() => (id === null ? null : defs.getDef(id)), [defs, id]);
  return useSyncExternalStore(defs.subscribe, get, serverNull);
}
