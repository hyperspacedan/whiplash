import type * as Y from "yjs";
import {
  CritiqueIssueSchema,
  planAiRun,
  planPrune,
  planReconcile,
  type CritiqueIssue,
  type IssueAuthor,
  type IssueCandidate,
  type IssueStatus,
} from "../domain/critique/issues";
import { runRules, type RuleFinding } from "../domain/critique/rules";
import { getBoardMaps } from "./board";
import { RECONCILE_ORIGIN } from "./origins";
import { docToTopology } from "./topology";

/*
 * The shared `critiques` map (design §4.2). Every write here uses RECONCILE_ORIGIN, which the
 * UndoManager never tracks, and only when the planners say a key changes, so clients converge
 * and stop writing.
 */

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// Plain-JSON values in a Y.Map keep their identity until replaced, so this memo hits on every render.
const issueMemo = new WeakMap<object, CritiqueIssue | null>();

/** The issue if `value` is a valid CritiqueIssue, else null. Memoised per object identity. */
export function readIssue(value: unknown): CritiqueIssue | null {
  if (!isObject(value)) return null;
  let issue = issueMemo.get(value);
  if (issue === undefined) {
    const r = CritiqueIssueSchema.safeParse(value);
    issue = r.success ? r.data : null;
    issueMemo.set(value, issue);
  }
  return issue;
}

/** Every valid issue stored under its own fingerprint. */
export function readIssues(doc: Y.Doc): Map<string, CritiqueIssue> {
  const out = new Map<string, CritiqueIssue>();
  getBoardMaps(doc).critiques.forEach((value, key) => {
    const issue = readIssue(value);
    if (issue && issue.fingerprint === key) out.set(key, issue);
  });
  return out;
}

/** Writes planner output; values are cloned so stored entries never share arrays with each other or callers. */
function writeIssues(doc: Y.Doc, sets: ReadonlyMap<string, CritiqueIssue>, deletes: readonly string[] = []): number {
  const writes = sets.size + deletes.length;
  if (writes === 0) return 0;
  const { critiques } = getBoardMaps(doc);
  doc.transact(() => {
    for (const [key, issue] of sets) critiques.set(key, structuredClone(issue));
    for (const key of deletes) critiques.delete(key);
  }, RECONCILE_ORIGIN);
  return writes;
}

function currentFindings(doc: Y.Doc): { findings: RuleFinding[]; nodeIds: Set<string> } {
  const topology = docToTopology(doc);
  return { findings: runRules(topology), nodeIds: new Set(topology.nodes.map((n) => n.id)) };
}

/**
 * Writes `plan` over `stored` plus the §4.2 prune of the merged result, in one transaction.
 * Deletes are idempotent, so clients pruning concurrently converge.
 */
function writeWithPrune(doc: Y.Doc, stored: ReadonlyMap<string, CritiqueIssue>, plan: Map<string, CritiqueIssue>): number {
  const merged = new Map(stored);
  for (const [key, issue] of plan) merged.set(key, issue);
  const pruned = planPrune(merged);
  for (const key of pruned) plan.delete(key);
  return writeIssues(doc, plan, pruned.filter((key) => stored.has(key)));
}

/** Design §4.3 live reconciliation, then the §4.2 prune: one RECONCILE_ORIGIN transaction, none when nothing changes. */
export function reconcileRules(doc: Y.Doc, now = Date.now()): { findings: RuleFinding[]; writes: number } {
  const { findings, nodeIds } = currentFindings(doc);
  const stored = readIssues(doc);
  const plan = planReconcile(stored, findings, nodeIds, now);
  return { findings, writes: writeWithPrune(doc, stored, plan) };
}

/**
 * Design §4.4 upsert of one AI run (`aiIssues` already guarded and capped), then the §4.2 prune,
 * in one transaction. Returns the number of keys set or deleted.
 */
export function applyAiRun(doc: Y.Doc, aiIssues: IssueCandidate[], by: IssueAuthor, now = Date.now()): number {
  const { findings } = currentFindings(doc);
  const stored = readIssues(doc);
  return writeWithPrune(doc, stored, planAiRun(stored, aiIssues, findings, by, now));
}

/** A user's status change (dismiss, reopen) or the post-fix resolve. No-op for unknown keys or same status. */
export function setIssueStatus(doc: Y.Doc, fingerprint: string, status: IssueStatus, now = Date.now()): void {
  const issue = readIssues(doc).get(fingerprint);
  if (!issue || issue.status === status) return;
  writeIssues(doc, new Map([[fingerprint, { ...issue, status, updatedAt: now }]]));
}
