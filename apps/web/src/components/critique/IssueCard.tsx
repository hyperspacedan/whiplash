"use client";

import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState, type FocusEvent, type MouseEvent } from "react";
import { applyIssueFix } from "../../doc/applyFix";
import { setIssueStatus } from "../../doc/critiques";
import type { Severity } from "../../domain/critique/categories";
import type { CritiqueIssue } from "../../domain/critique/issues";
import { validatePatches } from "../../domain/critique/patches";
import { useBoard } from "../editor/BoardContext";
import { formatRelative } from "./relativeTime";
import { useCritiqueTopology } from "./useIssueFlag";

export const STALE_FIX_TEXT = "Board changed — re-run critique";

const SOURCE_LABEL = { rule: "Rule", ai: "AI" } as const;
export const SEVERITY_DOT: Record<Severity, string> = {
  high: "var(--danger)",
  medium: "var(--draw-amber)",
  low: "var(--muted)",
};

const ACTION =
  "inline-flex h-7 items-center rounded-md border border-border bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-surface";
const PRIMARY =
  "inline-flex h-7 items-center rounded-md bg-brand px-2.5 text-[12px] font-medium text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40 dark:text-[#0e0e10]";

// Past this length the 3-line clamp is likely to cut the detail; offer to expand it.
const LONG_DETAIL = 150;

type Props = {
  issue: CritiqueIssue;
  now: number;
  /** Fits the viewport to the issue's nodes. */
  onShow: (issue: CritiqueIssue) => void;
  /** A Fix that turned out stale when applied. */
  onStale: () => void;
  /** Re-runs the live rules now (a reopened resolved issue whose cause is gone resolves again). */
  onReconcile: () => void;
};

/** One issue (design §4.8). Hover or focus highlights its nodes; a click fits them into view. */
export function IssueCard({ issue, now, onShow, onStale, onReconcile }: Props) {
  const board = useBoard();
  const { doc, critiques, endGesture } = board;
  const topology = useCritiqueTopology();
  const present = useIsPresent();
  const reduce = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const { fingerprint, fix } = issue;
  const open = issue.status === "open";
  // Re-validated against every reconciled topology, so a peer's edit disables a fix live.
  const fixValid = useMemo(() => (fix ? validatePatches(topology, fix).ok : null), [fix, topology]);
  // Only an open issue can be fixed; a resolved or dismissed card never offers an enabled Fix.
  const canFix = open && fixValid === true;

  const hover = () => {
    if (present) critiques.setHovered(fingerprint);
  };
  const unhover = () => {
    if (critiques.getHovered() === fingerprint) critiques.setHovered(null);
  };
  // A card that leaves (dismissed, resolved, moved to another section) gets no mouseleave: drop its hover.
  useEffect(() => {
    const drop = () => {
      if (critiques.getHovered() === fingerprint) critiques.setHovered(null);
    };
    if (!present) drop();
    return drop;
  }, [present, critiques, fingerprint]);
  const onBlur = (e: FocusEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) unhover();
  };
  // Action buttons act on the issue only; they don't also move the viewport.
  const act = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    fn();
  };

  const onFix = () => {
    // Re-reads the issue from the doc: a second click, or one on a card whose issue a peer just
    // closed, does nothing.
    const r = applyIssueFix(doc, fingerprint, board);
    // Reconcile now so the status and the topology used by fixValid update before the next click.
    if (r.ok) onReconcile();
    else if (r.reason === "stale") onStale();
  };
  const onDismiss = () => {
    setIssueStatus(doc, fingerprint, "dismissed");
    endGesture();
  };
  const onReopen = () => {
    setIssueStatus(doc, fingerprint, "open");
    endGesture();
    onReconcile();
  };

  const sources = [...issue.sources].sort();
  return (
    <motion.article
      layout={reduce ? false : "position"}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.16, ease: "easeOut" }}
      // An exiting card is a ghost: it must not count as the issue's card.
      data-testid={present ? "issue-card" : "issue-card-exiting"}
      aria-hidden={present ? undefined : true}
      data-fingerprint={fingerprint}
      data-status={issue.status}
      data-severity={issue.severity}
      data-sources={sources.join(" ")}
      className={`group/card cursor-pointer rounded-lg border border-border bg-surface p-3 transition-colors hover:border-border-strong focus-within:border-border-strong ${
        open ? "" : "opacity-80"
      } ${present ? "" : "pointer-events-none"}`}
      onMouseEnter={hover}
      onMouseLeave={unhover}
      onFocus={hover}
      onBlur={onBlur}
      onClick={() => onShow(issue)}
    >
      <div className="flex items-start gap-2">
        <span
          aria-hidden
          className="mt-[7px] size-2 flex-none rounded-full"
          style={{ background: open ? SEVERITY_DOT[issue.severity] : "var(--border-strong)" }}
        />
        <h3 className="min-w-0 flex-1 text-[13px] leading-5 font-medium">
          <button
            type="button"
            className="text-left hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            title="Show on canvas"
            onClick={act(() => onShow(issue))}
          >
            {issue.title}
          </button>
        </h3>
        <span className="flex flex-none gap-1">
          {sources.map((s) => (
            <span
              key={s}
              className="rounded border border-border px-1.5 text-[10px] leading-4 font-medium tracking-wide text-muted uppercase"
            >
              {SOURCE_LABEL[s]}
            </span>
          ))}
        </span>
      </div>

      <p className={`mt-1 pl-4 text-[12px] leading-[18px] text-muted ${expanded ? "" : "line-clamp-3"}`}>{issue.detail}</p>
      {issue.detail.length > LONG_DETAIL && (
        <button
          type="button"
          className="mt-0.5 ml-4 text-[12px] font-medium text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-brand"
          aria-expanded={expanded}
          onClick={act(() => setExpanded((v) => !v))}
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}

      <p className="mt-2 flex items-center gap-1.5 pl-4 text-[11px] leading-4 text-muted">
        <span aria-hidden className="size-1.5 flex-none rounded-full" style={{ background: issue.createdBy.color }} />
        <span className="truncate">{issue.createdBy.name}</span>
        <span aria-hidden>·</span>
        <time dateTime={new Date(issue.createdAt).toISOString()} className="flex-none">
          {formatRelative(issue.createdAt, now)}
        </time>
        {!open && (
          <>
            <span aria-hidden>·</span>
            <span className="flex-none">{issue.status === "resolved" ? "Resolved" : "Dismissed"}</span>
          </>
        )}
      </p>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-4">
        {fix && (
          <button
            type="button"
            data-testid="issue-fix"
            className={PRIMARY}
            disabled={!canFix}
            title={!open ? "Reopen to apply this fix" : fixValid ? issue.fixRationale : STALE_FIX_TEXT}
            onClick={act(onFix)}
          >
            Fix
          </button>
        )}
        {open ? (
          <button type="button" data-testid="issue-dismiss" className={ACTION} onClick={act(onDismiss)}>
            Dismiss
          </button>
        ) : (
          <button type="button" data-testid="issue-reopen" className={ACTION} onClick={act(onReopen)}>
            Reopen
          </button>
        )}
        {fix && open && !fixValid && (
          <span data-testid="issue-fix-stale" className="w-full text-[11px] leading-4 text-muted">
            {STALE_FIX_TEXT}
          </span>
        )}
      </div>
    </motion.article>
  );
}
