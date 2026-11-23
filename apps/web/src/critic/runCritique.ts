import { AiCritiqueSchema, guardAiCritique } from "../domain/critique/aiSchema";
import { toAiView } from "../domain/critique/aiView";
import { IDS_MAX, truncateIssueText, unionSources, type IssueCandidate } from "../domain/critique/issues";
import { MAX_PATCHES } from "../domain/critique/patches";
import { buildPrompt } from "../domain/critique/prompt";
import { severityRank } from "../domain/critique/categories";
import { runRules, type RuleFinding } from "../domain/critique/rules";
import type { Topology } from "../domain/topology";
import { CriticError } from "./errors";
import type { CriticClient, CritiqueResult } from "./types";

/** A rule finding as a candidate, capped like the reconciler caps it (issues.ts ruleFields). */
function fromFinding(f: RuleFinding): IssueCandidate | null {
  if (f.nodeIds.length > IDS_MAX) return null;
  const fix = f.fix !== undefined && f.fix.length <= MAX_PATCHES ? f.fix : undefined;
  const rationale = fix !== undefined ? f.fixRationale : undefined;
  const text = truncateIssueText({
    title: f.title,
    detail: f.detail,
    ...(rationale !== undefined ? { fixRationale: rationale } : {}),
  });
  const c: IssueCandidate = {
    fingerprint: f.fingerprint,
    category: f.category,
    severity: f.severity,
    title: text.title,
    detail: text.detail,
    nodeIds: f.nodeIds,
    edgeIds: f.edgeIds.slice(0, IDS_MAX),
    sources: ["rule"],
  };
  if (fix !== undefined) c.fix = fix;
  if (text.fixRationale !== undefined) c.fixRationale = text.fixRationale;
  return c;
}

/** Same fingerprint from both: sources unioned, AI text and fix win, severity is the max. */
function merge(rule: IssueCandidate, ai: IssueCandidate): IssueCandidate {
  const out: IssueCandidate = {
    ...rule,
    title: ai.title,
    detail: ai.detail,
    severity: severityRank(ai.severity) > severityRank(rule.severity) ? ai.severity : rule.severity,
    edgeIds: [...new Set([...rule.edgeIds, ...ai.edgeIds])].slice(0, IDS_MAX),
    sources: unionSources(rule.sources, ai.sources),
  };
  // A fix travels with its own rationale.
  const src = ai.fix !== undefined ? ai : rule;
  delete out.fix;
  delete out.fixRationale;
  if (src.fix !== undefined) out.fix = src.fix;
  if (src.fixRationale !== undefined) out.fixRationale = src.fixRationale;
  return out;
}

function toCriticError(e: unknown): CriticError {
  if (e instanceof CriticError) return e;
  const name = typeof e === "object" && e !== null && "name" in e ? (e as { name: unknown }).name : "";
  // Never pass an upstream message through: only fixed copy reaches the user.
  return new CriticError(name === "TimeoutError" || name === "AbortError" ? "timed_out" : "network");
}

/**
 * Spec §5.8 pipeline, shared by the browser and `/api/critique`: rules → (optional) AI with the
 * board view and rule findings → wire-schema validation → guards → merged candidates.
 */
export async function runCritique(
  topology: Topology,
  client: CriticClient | null,
  opts: { signal?: AbortSignal; now?: () => number } = {},
): Promise<CritiqueResult> {
  const now = opts.now ?? Date.now;
  const start = now();
  const findings = runRules(topology);
  const rules = findings.map(fromFinding).filter((c): c is IssueCandidate => c !== null);

  if (client === null) {
    return { issues: rules, provider: "rules", model: null, durationMs: now() - start };
  }

  const view = toAiView(topology);
  const { system, user } = buildPrompt(view, findings);
  let raw: unknown;
  try {
    raw = await client.complete({ system, user, view }, opts.signal ?? new AbortController().signal);
  } catch (e) {
    throw toCriticError(e);
  }
  const parsed = AiCritiqueSchema.safeParse(raw);
  if (!parsed.success) throw new CriticError("invalid_response");
  const ai = guardAiCritique(parsed.data, topology);

  const aiByFp = new Map(ai.map((c) => [c.fingerprint, c]));
  const ruleFps = new Set(rules.map((c) => c.fingerprint));
  const issues = [
    ...rules.map((r) => {
      const a = aiByFp.get(r.fingerprint);
      return a ? merge(r, a) : r;
    }),
    ...ai.filter((c) => !ruleFps.has(c.fingerprint)),
  ];
  return { issues, provider: client.provider, model: client.model, durationMs: now() - start };
}
