import { useCallback, useSyncExternalStore } from "react";
import type { FlagKind, IssueFlag } from "../../doc/critiqueStore";
import type { CritiqueIssue } from "../../domain/critique/issues";
import type { Topology } from "../../domain/topology";
import { useBoard } from "../editor/BoardContext";

const EMPTY: CritiqueIssue[] = [];
const serverEmpty = () => EMPTY;
const serverNone = (): IssueFlag => "none";

/** The board's valid critique issues in panel order (open first, then severity, then age). */
export function useCritiqueIssues(): CritiqueIssue[] {
  const { critiques } = useBoard();
  return useSyncExternalStore(critiques.subscribe, critiques.getIssues, serverEmpty);
}

/** A node's or edge's flag; re-renders only when that id's flag changes. */
export function useIssueFlag(kind: FlagKind, id: string): IssueFlag {
  const { critiques } = useBoard();
  const get = useCallback(() => critiques.getFlag(kind, id), [critiques, kind, id]);
  return useSyncExternalStore(critiques.subscribe, get, serverNone);
}

/** The topology from the reconciler's last run. */
export function useCritiqueTopology(): Topology {
  const { critiques } = useBoard();
  return useSyncExternalStore(critiques.subscribe, critiques.getTopology, critiques.getTopology);
}
