import { useCallback, useEffect } from "react";
import { getBoardMaps } from "../../doc/board";
import { reconcileRules } from "../../doc/critiques";
import { docToTopology } from "../../doc/topology";
import type { RuleFinding } from "../../domain/critique/rules";
import { useBoard } from "../editor/BoardContext";

const DEBOUNCE_MS = 300;

/**
 * Design §4.3 live rules, run by every client: re-runs the rules 300 ms after the last change to
 * nodes, edges or component defs (and once on mount), writing only through `reconcileRules`
 * (RECONCILE_ORIGIN, compare-before-set). No sync gate: an unsynced doc has no critiques to
 * resolve wrongly. Mount once per board.
 */
export function useReconciler(): { runNow(): RuleFinding[] } {
  const { doc, critiques } = useBoard();

  const runNow = useCallback(() => {
    const { findings } = reconcileRules(doc);
    critiques.setTopology(docToTopology(doc));
    return findings;
  }, [doc, critiques]);

  useEffect(() => {
    const { nodes, edges, componentDefs } = getBoardMaps(doc);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        runNow();
      }, DEBOUNCE_MS);
    };
    runNow();
    nodes.observeDeep(schedule);
    edges.observeDeep(schedule);
    componentDefs.observeDeep(schedule);
    return () => {
      if (timer !== null) clearTimeout(timer);
      nodes.unobserveDeep(schedule);
      edges.unobserveDeep(schedule);
      componentDefs.unobserveDeep(schedule);
    };
  }, [doc, runNow]);

  return { runNow };
}
