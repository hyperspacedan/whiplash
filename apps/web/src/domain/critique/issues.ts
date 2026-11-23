import { z } from "zod";
import { ELEMENT_ID } from "../ids";
import { CATEGORIES, SEVERITIES, severityRank } from "./categories";
import { MAX_PATCHES, PatchSchema } from "./patches";
import type { RuleFinding } from "./rules";

export const TITLE_MAX = 120;
export const DETAIL_MAX = 1000;
export const FIX_RATIONALE_MAX = 500;
export const IDS_MAX = 50;
export const MAX_STORED_ISSUES = 200;

export const SOURCES = ["rule", "ai"] as const;
export type Source = (typeof SOURCES)[number];
export const RULES_AUTHOR = { name: "Rules", color: "#64748b" } as const;

const IDS = z.array(ELEMENT_ID).max(IDS_MAX);

/** Spec §5.7 with the design §4.2 caps. Peer data: always read through this schema. */
export const CritiqueIssueSchema = z.object({
  fingerprint: z.string().min(1),
  category: z.enum(CATEGORIES),
  severity: z.enum(SEVERITIES),
  title: z.string().max(TITLE_MAX),
  detail: z.string().max(DETAIL_MAX),
  nodeIds: IDS,
  edgeIds: IDS,
  sources: z
    .array(z.enum(SOURCES))
    .min(1)
    .refine((s) => new Set(s).size === s.length, "sources must be unique"),
  fix: z.array(PatchSchema).max(MAX_PATCHES).optional(),
  fixRationale: z.string().max(FIX_RATIONALE_MAX).optional(),
  status: z.enum(["open", "resolved", "dismissed"]),
  createdBy: z.object({ name: z.string().min(1).max(32), color: z.string().max(32) }),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type CritiqueIssue = z.infer<typeof CritiqueIssueSchema>;
export type IssueStatus = CritiqueIssue["status"];
export type IssueAuthor = CritiqueIssue["createdBy"];
export type IssueCandidate = Omit<CritiqueIssue, "status" | "createdBy" | "createdAt" | "updatedAt">;

/** Cut to `max` UTF-16 units without leaving half a surrogate pair. */
function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const code = s.charCodeAt(max - 1);
  return s.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}

/** Design §4.2: over-long text is truncated, not rejected. */
export function truncateIssueText<T extends { title: string; detail: string; fixRationale?: string }>(c: T): T {
  const out = { ...c, title: cut(c.title, TITLE_MAX), detail: cut(c.detail, DETAIL_MAX) };
  if (c.fixRationale !== undefined) out.fixRationale = cut(c.fixRationale, FIX_RATIONALE_MAX);
  return out;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((v, i) => deepEqual(v, bb[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
  for (const k of keys) if (!deepEqual(ao[k], bo[k])) return false;
  return true;
}

const SEMANTIC_KEYS = [
  "category",
  "severity",
  "title",
  "detail",
  "nodeIds",
  "edgeIds",
  "sources",
  "fix",
  "fixRationale",
  "status",
] as const satisfies readonly (keyof CritiqueIssue)[];

/** Design §4.2 semantic equality: ignores createdAt, updatedAt and createdBy. */
export function sameIssue(a: CritiqueIssue, b: CritiqueIssue): boolean {
  return SEMANTIC_KEYS.every((k) => deepEqual(a[k], b[k]));
}

/** Canonical order (rule before ai) so every client computes the same array. */
export function unionSources(...lists: readonly Source[][]): Source[] {
  const all = new Set(lists.flat());
  return SOURCES.filter((s) => all.has(s));
}

const isOnly = (sources: readonly Source[], s: Source) => sources.length === 1 && sources[0] === s;

/** Sets or removes an optional key so we never store `undefined`. */
function withOptional<T extends object, K extends string, V>(o: T, key: K, value: V | undefined): T {
  const out = { ...o } as Record<string, unknown>;
  if (value === undefined) delete out[key];
  else out[key] = value;
  return out as T;
}

/** The finding-owned fields, capped so the stored value always passes CritiqueIssueSchema. */
function ruleFields(f: RuleFinding) {
  const fix = f.fix !== undefined && f.fix.length <= MAX_PATCHES ? f.fix : undefined;
  // Drop the rationale together with a fix that is over the cap.
  const keepRationale = f.fixRationale !== undefined && (fix !== undefined || f.fix === undefined);
  const text = truncateIssueText({
    title: f.title,
    detail: f.detail,
    ...(keepRationale ? { fixRationale: f.fixRationale } : {}),
  });
  return {
    severity: f.severity,
    title: text.title,
    detail: text.detail,
    edgeIds: f.edgeIds.slice(0, IDS_MAX),
    fix,
    fixRationale: text.fixRationale,
  };
}

function applyRuleFields(issue: CritiqueIssue, f: RuleFinding): CritiqueIssue {
  const { fix, fixRationale, ...rest } = ruleFields(f);
  return withOptional(withOptional({ ...issue, ...rest }, "fix", fix), "fixRationale", fixRationale);
}

function record(out: Map<string, CritiqueIssue>, old: CritiqueIssue | undefined, next: CritiqueIssue, now: number): void {
  if (old && sameIssue(old, next)) return;
  out.set(next.fingerprint, old ? { ...next, createdAt: old.createdAt, createdBy: old.createdBy, updatedAt: now } : next);
}

/**
 * Design §4.3 live reconciliation. Returns only the keys whose value must change; each value is
 * the full new issue.
 */
export function planReconcile(
  stored: ReadonlyMap<string, CritiqueIssue>,
  findings: RuleFinding[],
  nodeIds: ReadonlySet<string>,
  now: number,
): Map<string, CritiqueIssue> {
  const out = new Map<string, CritiqueIssue>();
  const byFp = new Map(findings.map((f) => [f.fingerprint, f]));

  for (const [key, issue] of stored) {
    if (issue.status === "dismissed") continue;
    if (issue.nodeIds.some((id) => !nodeIds.has(id))) {
      if (issue.status !== "resolved") record(out, issue, { ...issue, status: "resolved" }, now);
      continue;
    }
    const f = byFp.get(key);
    if (!issue.sources.includes("rule")) {
      // Rules are ground truth: a live finding adopts an AI-only issue holding its key.
      if (f) record(out, issue, { ...issue, sources: unionSources(issue.sources, ["rule"]), status: "open" }, now);
      continue;
    }
    if (f) {
      const reopened: CritiqueIssue = { ...issue, status: "open" };
      record(out, issue, isOnly(issue.sources, "rule") ? applyRuleFields(reopened, f) : reopened, now);
    } else if (issue.status === "open") {
      record(out, issue, { ...issue, status: "resolved" }, now);
    }
  }

  for (const f of findings) {
    if (stored.has(f.fingerprint) || out.has(f.fingerprint)) continue;
    // A finding we can't store validly would be re-created on every run; skip it instead.
    if (f.nodeIds.length > IDS_MAX) continue;
    const base: CritiqueIssue = {
      fingerprint: f.fingerprint,
      category: f.category,
      severity: f.severity,
      title: "",
      detail: "",
      nodeIds: f.nodeIds,
      edgeIds: [],
      sources: ["rule"],
      status: "open",
      createdBy: { ...RULES_AUTHOR },
      createdAt: now,
      updatedAt: now,
    };
    out.set(f.fingerprint, applyRuleFields(base, f));
  }
  return out;
}

/**
 * Design §4.4 "Merge on upsert" and "AI-only issues are replaced". `aiIssues` are already guarded
 * and capped; `findings` are the current rule findings.
 */
export function planAiRun(
  stored: ReadonlyMap<string, CritiqueIssue>,
  aiIssues: IssueCandidate[],
  findings: RuleFinding[],
  by: IssueAuthor,
  now: number,
): Map<string, CritiqueIssue> {
  const out = new Map<string, CritiqueIssue>();
  const live = new Set(findings.map((f) => f.fingerprint));
  const seen = new Set<string>();

  for (const c of aiIssues) {
    const key = c.fingerprint;
    seen.add(key);
    const ruleSrc: Source[] = live.has(key) ? ["rule"] : [];
    const old = stored.get(key);
    const base = out.get(key) ?? old;
    if (!base) {
      const created: CritiqueIssue = {
        ...c,
        sources: unionSources(c.sources, ["ai"], ruleSrc),
        status: "open",
        createdBy: { name: by.name, color: by.color },
        createdAt: now,
        updatedAt: now,
      };
      out.set(key, withOptional(withOptional(created, "fix", c.fix), "fixRationale", c.fixRationale));
      continue;
    }
    const sources = unionSources(base.sources, c.sources, ["ai"], ruleSrc);
    const status: CritiqueIssue["status"] =
      base.status === "dismissed"
        ? "dismissed"
        : base.status === "resolved" && sources.includes("rule") && !live.has(key)
          ? "resolved"
          : "open";
    let next: CritiqueIssue = {
      ...base,
      sources,
      title: c.title,
      detail: c.detail,
      severity: severityRank(c.severity) > severityRank(base.severity) ? c.severity : base.severity,
      edgeIds: [...new Set([...base.edgeIds, ...c.edgeIds])].slice(0, IDS_MAX),
      status,
    };
    // A fix travels with its own rationale (as in runCritique's merge).
    const src = c.fix ? c : base;
    next = withOptional(next, "fix", src.fix);
    next = withOptional(next, "fixRationale", src.fixRationale);
    if (!old) out.set(key, next); // created earlier in this run (duplicate candidate)
    else if (sameIssue(old, next)) out.delete(key);
    else out.set(key, { ...next, createdAt: old.createdAt, createdBy: old.createdBy, updatedAt: now });
  }

  for (const [key, issue] of stored) {
    if (seen.has(key)) continue;
    if (live.has(key) && !issue.sources.includes("rule")) {
      // Never resolve a live structural issue: the rule takes it over (dismissed stays dismissed).
      const status = issue.status === "dismissed" ? "dismissed" : "open";
      record(out, issue, { ...issue, sources: ["rule"], status }, now);
    } else if (isOnly(issue.sources, "ai")) {
      if (issue.status === "open") record(out, issue, { ...issue, status: "resolved" }, now);
    } else if (issue.sources.includes("ai")) {
      record(out, issue, { ...issue, sources: issue.sources.filter((s) => s !== "ai") }, now);
    }
  }
  return out;
}

/** Design §4.2: past `max` entries, the oldest resolved issues go first. Open and dismissed stay. */
export function planPrune(stored: ReadonlyMap<string, CritiqueIssue>, max = MAX_STORED_ISSUES): string[] {
  const excess = stored.size - max;
  if (excess <= 0) return [];
  return [...stored]
    .filter(([, i]) => i.status === "resolved")
    .sort(([ka, a], [kb, b]) => a.updatedAt - b.updatedAt || (ka < kb ? -1 : ka > kb ? 1 : 0))
    .slice(0, excess)
    .map(([k]) => k);
}
