import { useSyncExternalStore } from "react";
import type { FlowSnapshot, FlowStore } from "../doc/flowStore";

const EMPTY: FlowSnapshot = { nodes: [], edges: [] };

/** Subscribe a component to the Y.Doc-backed flow projection. */
export function useFlowStore(store: FlowStore): FlowSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => EMPTY);
}
