import { z } from "zod";
import { EDGE_KINDS, type Topology } from "../topology";
import { CATEGORIES, SEVERITIES } from "./categories";
import { fingerprint } from "./fingerprint";
import { IDS_MAX, truncateIssueText, type IssueCandidate } from "./issues";
import { PatchSchema, validatePatches, type Patch } from "./patches";

/** Design §4.2: at most this many issues are kept from one AI run. */
export const MAX_AI_ISSUES = 50;

/*
 * Design §4.6 wire schema for structured output. Only constructs Anthropic structured outputs and
 * OpenAI strict mode both accept: strict objects, every property required (nullable, not
 * optional), anyOf (a plain z.union, never z.discriminatedUnion, which emits oneOf), no length,
 * range or pattern constraints. The caps and the strict PatchSchema apply after parsing.
 */
const WireAddNode = z.strictObject({
  op: z.literal("addNode"),
  ref: z.string(),
  kind: z.string(),
  label: z.string(),
  near: z.string().nullable(),
  data: z
    .strictObject({
      rps: z.number().nullable(),
      capacityRps: z.number().nullable(),
      replicas: z.number().nullable(),
      notes: z.string().nullable(),
    })
    .nullable(),
});
const WireAddEdge = z.strictObject({
  op: z.literal("addEdge"),
  source: z.string(),
  target: z.string(),
  kind: z.enum(EDGE_KINDS),
});
const WireRemoveEdge = z.strictObject({ op: z.literal("removeEdge"), edgeId: z.string() });
const WireUpdateNodeData = z.strictObject({
  op: z.literal("updateNodeData"),
  nodeId: z.string(),
  field: z.enum(["label", "rps", "capacityRps", "replicas", "notes"]),
  value: z.union([z.string(), z.number(), z.null()]),
});
const WireInsertBetween = z.strictObject({
  op: z.literal("insertBetween"),
  edgeId: z.string(),
  kind: z.string(),
  label: z.string(),
});
const WirePatch = z.union([WireAddNode, WireAddEdge, WireRemoveEdge, WireUpdateNodeData, WireInsertBetween]);
type WirePatch = z.infer<typeof WirePatch>;

/** The response shape around a given `fix` schema (strict for the JSON Schema, lenient for parsing). */
function aiCritiqueShape<F extends z.ZodType>(fix: F) {
  return z.strictObject({
    issues: z.array(
      z.strictObject({
        category: z.enum(CATEGORIES),
        severity: z.enum(SEVERITIES),
        title: z.string(),
        detail: z.string(),
        nodeIds: z.array(z.string()),
        edgeIds: z.array(z.string()),
        fix,
        fixRationale: z.string().nullable(),
      }),
    ),
  });
}

/** The strict wire schema: the JSON Schema sent to providers, and the first parse. */
export const AiCritiqueSchema = aiCritiqueShape(z.array(WirePatch).nullable());
export type AiCritique = z.infer<typeof AiCritiqueSchema>;

/*
 * Plan Review Focus 1: a bad patch removes that issue's fix, never the whole response. When the
 * strict parse fails, this pass accepts any fix array; guardAiCritique then drops each fix whose
 * patches fail WirePatch, PatchSchema or validatePatches.
 */
const LenientAiCritiqueSchema = aiCritiqueShape(z.array(z.unknown()).nullable());
export type LenientAiCritique = z.infer<typeof LenientAiCritiqueSchema>;

/** The strict parse if it passes, else the lenient one, else null (`invalid_response`). */
export function parseAiCritique(raw: unknown): LenientAiCritique | null {
  const strict = AiCritiqueSchema.safeParse(raw);
  if (strict.success) return strict.data;
  const lenient = LenientAiCritiqueSchema.safeParse(raw);
  return lenient.success ? lenient.data : null;
}

export function aiCritiqueJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(AiCritiqueSchema) as Record<string, unknown>;
}

/** Wire → PatchSchema input: a null optional field means "absent". */
function fromWire(p: WirePatch): unknown {
  if (p.op !== "addNode") return p;
  const { near, data, ...rest } = p;
  const out: Record<string, unknown> = { ...rest };
  if (near !== null) out.near = near;
  if (data !== null) {
    // rps/capacityRps null equals the new-node default, so dropping it changes nothing.
    const d = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null));
    if (Object.keys(d).length > 0) out.data = d;
  }
  return out;
}

/**
 * The fix if every patch passes the wire schema and PatchSchema and the whole list passes
 * validatePatches; else undefined.
 */
function guardFix(wire: readonly unknown[] | null, topology: Topology): Patch[] | undefined {
  if (wire === null || wire.length === 0) return undefined;
  const patches: Patch[] = [];
  for (const raw of wire) {
    const w = WirePatch.safeParse(raw);
    if (!w.success) return undefined;
    const r = PatchSchema.safeParse(fromWire(w.data));
    if (!r.success) return undefined;
    patches.push(r.data);
  }
  return validatePatches(topology, patches).ok ? patches : undefined;
}

/**
 * Design §4.6 post-parse guards: unknown ids dropped, each kept edge's endpoints added to nodeIds
 * (capped at IDS_MAX), issues left with no ids dropped, invalid or stale fixes dropped whole (the
 * issue stays), text truncated, fingerprints de-duplicated (first wins), at most MAX_AI_ISSUES kept.
 */
export function guardAiCritique(raw: LenientAiCritique, topology: Topology): IssueCandidate[] {
  const nodeIds = new Set(topology.nodes.map((n) => n.id));
  const edgeById = new Map(topology.edges.map((e) => [e.id, e]));
  const out: IssueCandidate[] = [];
  const seen = new Set<string>();

  for (const i of raw.issues) {
    if (out.length >= MAX_AI_ISSUES) break;
    const edges = [...new Set(i.edgeIds.filter((id) => edgeById.has(id)))].slice(0, IDS_MAX);
    // An edge's endpoints belong to the issue too: an edge-only issue then gets a real fingerprint,
    // resolves when its nodes go, and its card can show them.
    const endpoints = edges.flatMap((id) => {
      const e = edgeById.get(id)!;
      return [e.source, e.target];
    });
    const nodes = [...new Set([...i.nodeIds, ...endpoints].filter((id) => nodeIds.has(id)))].slice(0, IDS_MAX);
    if (nodes.length === 0 && edges.length === 0) continue;
    const fp = fingerprint(i.category, nodes);
    if (seen.has(fp)) continue;
    seen.add(fp);

    const fix = guardFix(i.fix, topology);
    // A rationale only explains a fix; it goes with it.
    const rationale = fix !== undefined && i.fixRationale !== null && i.fixRationale.length > 0 ? i.fixRationale : undefined;
    const text = truncateIssueText({
      title: i.title,
      detail: i.detail,
      ...(rationale !== undefined ? { fixRationale: rationale } : {}),
    });
    const c: IssueCandidate = {
      fingerprint: fp,
      category: i.category,
      severity: i.severity,
      title: text.title,
      detail: text.detail,
      nodeIds: nodes,
      edgeIds: edges,
      sources: ["ai"],
    };
    if (fix !== undefined) c.fix = fix;
    if (text.fixRationale !== undefined) c.fixRationale = text.fixRationale;
    out.push(c);
  }
  return out;
}
