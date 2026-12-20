"use client";

import { useReactFlow } from "@xyflow/react";
import { ChevronRight } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useCallback, useEffect, useState, type Ref } from "react";
import { SEVERITIES, type Severity } from "../../domain/critique/categories";
import type { CritiqueIssue } from "../../domain/critique/issues";
import { useToast } from "../ui/ToastContext";
import { IssueCard, SEVERITY_DOT, STALE_FIX_TEXT } from "./IssueCard";
import { useCritiqueIssues } from "./useIssueFlag";

const SEVERITY_LABEL: Record<Severity, string> = { high: "High", medium: "Medium", low: "Low" };
const TICK_MS = 30_000;

/** Wall-clock time for relative timestamps, refreshed every 30 s (UI state only). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, []);
  return now;
}

type Props = {
  /** Re-runs the live rules now. */
  onReconcile: () => void;
  /** The scroll container (Run critique scrolls it to the top). */
  ref?: Ref<HTMLDivElement>;
  /** The last run's "N new issues", for the live region. Run critique empties it when a run starts. */
  announcement: string;
};

/**
 * Design §4.8: the shared critique panel. Open issues grouped by severity, then a collapsed
 * "Resolved & dismissed" section.
 */
export function CritiquePanel({ onReconcile, ref, announcement }: Props) {
  const issues = useCritiqueIssues();
  const now = useNow();
  const { fitView, getNode } = useReactFlow();
  const [showClosed, setShowClosed] = useState(false);
  const toast = useToast();
  const onStale = useCallback(() => toast("error", STALE_FIX_TEXT), [toast]);

  const onShow = useCallback(
    (issue: CritiqueIssue) => {
      const nodes = issue.nodeIds.filter((id) => getNode(id) !== undefined).map((id) => ({ id }));
      if (nodes.length > 0) void fitView({ nodes, padding: 0.4, duration: 300 });
    },
    [fitView, getNode],
  );

  const open = issues.filter((i) => i.status === "open");
  const closed = issues.filter((i) => i.status !== "open");
  const card = (i: CritiqueIssue) => (
    <IssueCard key={i.fingerprint} issue={i} now={now} onShow={onShow} onStale={onStale} onReconcile={onReconcile} />
  );

  return (
    <section data-testid="critique-panel" data-tour="critique-panel" aria-labelledby="critique-heading" className="flex min-h-0 flex-1 flex-col border-t border-border">
      <header className="flex flex-none items-center gap-2 px-4 pt-3 pb-2">
        <h2 id="critique-heading" className="text-sm font-semibold">
          Critique
        </h2>
        <span
          data-testid="critique-open-count"
          aria-label={`${open.length} open issue${open.length === 1 ? "" : "s"}`}
          className={`min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-semibold tabular-nums ${
            open.length > 0 ? "bg-danger text-white dark:text-[#0e0e10]" : "bg-surface-2 text-muted"
          }`}
        >
          {open.length}
        </span>
      </header>

      <div ref={ref} className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {open.length === 0 ? (
          <div className="px-1 py-3">
            <p className="text-[13px] font-medium">No issues found</p>
            <p className="mt-1 text-[12px] leading-[18px] text-muted">
              Rules check the board as you edit. Use Run critique in the top bar to check again.
            </p>
          </div>
        ) : (
          SEVERITIES.map((s) => {
            const group = open.filter((i) => i.severity === s);
            if (group.length === 0) return null;
            return (
              <div key={s} role="group" aria-labelledby={`critique-sev-${s}`} className="mt-1">
                <h3
                  id={`critique-sev-${s}`}
                  className="flex items-center gap-1.5 px-1 pt-2 pb-1.5 text-[11px] font-medium tracking-wide text-muted uppercase"
                >
                  <span aria-hidden className="size-1.5 rounded-full" style={{ background: SEVERITY_DOT[s] }} />
                  {SEVERITY_LABEL[s]}
                  <span className="tabular-nums">({group.length})</span>
                </h3>
                <div className="flex flex-col gap-2">
                  <AnimatePresence initial={false}>{group.map(card)}</AnimatePresence>
                </div>
              </div>
            );
          })
        )}

        {closed.length > 0 && (
          <div className="mt-3 border-t border-border pt-2">
            <button
              type="button"
              data-testid="critique-closed-toggle"
              aria-expanded={showClosed}
              aria-controls="critique-closed"
              onClick={() => setShowClosed((v) => !v)}
              className="flex w-full items-center gap-1 rounded-md px-1 py-1.5 text-left text-[12px] font-medium text-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
            >
              <ChevronRight
                size={14}
                aria-hidden
                className={`flex-none transition-transform motion-reduce:transition-none ${showClosed ? "rotate-90" : ""}`}
              />
              Resolved &amp; dismissed <span className="tabular-nums">({closed.length})</span>
            </button>
            {showClosed && (
              <div id="critique-closed" data-testid="critique-closed" className="mt-1 flex flex-col gap-2">
                <AnimatePresence initial={false}>{closed.map(card)}</AnimatePresence>
              </div>
            )}
          </div>
        )}
      </div>
      <p data-testid="critique-announce" role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </p>
    </section>
  );
}
