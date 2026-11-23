import { z } from "zod";
import { getCatalogEntry } from "../catalog";
import { CUSTOM_DELETED_KIND, parseCustomKind } from "../componentDefs";
import { ELEMENT_ID, GROUP_KIND, NOTE_KIND } from "../ids";
import { EDGE_KINDS, isConnectableKind, type Topology } from "../topology";

export const MAX_PATCHES = 10;

/** A temp id for a node created earlier in the same fix. */
const REF = z.string().regex(/^[a-z][a-z0-9_]{0,15}$/, "ref must match ^[a-z][a-z0-9_]{0,15}$");
/** Node ids from the board, or (for addEdge endpoints) an earlier ref; refs are a subset of ELEMENT_ID. */
const NODE_ID = ELEMENT_ID;
const KIND = z.string().min(1).max(100);
export const LABEL_MAX = 80;
const LABEL = z.string().min(1).max(LABEL_MAX);
const RPS = z.number().min(0).nullable();
const REPLICAS = z.number().int().min(1).max(100);
const NOTES = z.string().max(1000);

const FIELD_VALUE = {
  label: LABEL,
  rps: RPS,
  capacityRps: RPS,
  replicas: REPLICAS,
  notes: NOTES,
} as const;
const FIELDS = ["label", "rps", "capacityRps", "replicas", "notes"] as const;

const AddNode = z.strictObject({
  op: z.literal("addNode"),
  ref: REF,
  kind: KIND,
  label: LABEL,
  near: NODE_ID.optional(),
  data: z
    .strictObject({ rps: RPS, capacityRps: RPS, replicas: REPLICAS, notes: NOTES })
    .partial()
    .optional(),
});

const AddEdge = z.strictObject({
  op: z.literal("addEdge"),
  source: NODE_ID,
  target: NODE_ID,
  kind: z.enum(EDGE_KINDS),
});

const RemoveEdge = z.strictObject({ op: z.literal("removeEdge"), edgeId: ELEMENT_ID });

const UpdateNodeData = z
  .strictObject({
    op: z.literal("updateNodeData"),
    nodeId: NODE_ID,
    field: z.enum(FIELDS),
    value: z.union([z.string(), z.number(), z.null()]),
  })
  .superRefine((p, ctx) => {
    const r = FIELD_VALUE[p.field].safeParse(p.value);
    if (!r.success) {
      ctx.addIssue({ code: "custom", path: ["value"], message: `invalid ${p.field}: ${r.error.issues[0].message}` });
    }
  });

const InsertBetween = z.strictObject({
  op: z.literal("insertBetween"),
  edgeId: ELEMENT_ID,
  kind: KIND,
  label: LABEL,
});

/** Spec §5.6 / design §4.7: the only ways the critic may change the board. */
export const PatchSchema = z.discriminatedUnion("op", [AddNode, AddEdge, RemoveEdge, UpdateNodeData, InsertBetween]);
export type Patch = z.infer<typeof PatchSchema>;

/** Builds a patch label from `base` + `suffix` that fits LABEL_MAX, cutting `base` (surrogate-safe). */
export function patchLabel(base: string, suffix = ""): string {
  const room = LABEL_MAX - suffix.length;
  let head = base;
  if (head.length > room) {
    const code = head.charCodeAt(room - 1);
    head = head.slice(0, code >= 0xd800 && code <= 0xdbff ? room - 1 : room);
  }
  const label = `${head}${suffix}`.trim();
  return label.length > 0 ? label : "Node";
}

type Result = { ok: true } | { ok: false; reason: string };
const fail = (i: number, reason: string): Result => ({ ok: false, reason: `patch ${i}: ${reason}` });

function kindProblem(topology: Topology, kind: string): string | null {
  if (kind === NOTE_KIND || kind === GROUP_KIND || kind === CUSTOM_DELETED_KIND) return `kind '${kind}' is not allowed`;
  const defId = parseCustomKind(kind);
  if (defId !== null) {
    return topology.componentDefs.some((d) => d.id === defId) ? null : `missing component definition '${defId}'`;
  }
  return getCatalogEntry(kind) ? null : `unknown kind '${kind}'`;
}

/**
 * Design §4.7. Pure: checks the patches against `topology`, in order. A ref is visible only to
 * patches after the addNode that defines it, and only as an addEdge endpoint (`near` and
 * `updateNodeData.nodeId` must name existing nodes). An edge removed or split by one patch can't
 * be targeted by another.
 */
export function validatePatches(topology: Topology, patches: Patch[]): Result {
  if (patches.length > MAX_PATCHES) return { ok: false, reason: `more than ${MAX_PATCHES} patches` };
  const nodeKind = new Map(topology.nodes.map((n) => [n.id, n.kind]));
  const edgeIds = new Set(topology.edges.map((e) => e.id));
  const refs = new Set<string>();
  const consumedEdges = new Set<string>();

  for (const [i, raw] of patches.entries()) {
    const parsed = PatchSchema.safeParse(raw);
    if (!parsed.success) return fail(i, parsed.error.issues[0].message);
    const p = parsed.data;
    switch (p.op) {
      case "addNode": {
        if (refs.has(p.ref)) return fail(i, `duplicate ref '${p.ref}'`);
        if (nodeKind.has(p.ref)) return fail(i, `ref '${p.ref}' collides with an existing node id`);
        const k = kindProblem(topology, p.kind);
        if (k) return fail(i, k);
        if (p.near !== undefined && !nodeKind.has(p.near)) return fail(i, `near references missing node '${p.near}'`);
        refs.add(p.ref);
        break;
      }
      case "addEdge": {
        for (const end of [p.source, p.target]) {
          if (refs.has(end)) continue;
          const kind = nodeKind.get(end);
          if (kind === undefined) return fail(i, `references missing node '${end}'`);
          if (!isConnectableKind(kind)) return fail(i, `node '${end}' cannot be connected`);
        }
        break;
      }
      case "removeEdge":
      case "insertBetween": {
        if (!edgeIds.has(p.edgeId)) return fail(i, `references missing edge '${p.edgeId}'`);
        if (consumedEdges.has(p.edgeId)) return fail(i, `edge '${p.edgeId}' is already removed or split by this fix`);
        if (p.op === "insertBetween") {
          const k = kindProblem(topology, p.kind);
          if (k) return fail(i, k);
        }
        consumedEdges.add(p.edgeId);
        break;
      }
      case "updateNodeData": {
        if (!nodeKind.has(p.nodeId)) return fail(i, `references missing node '${p.nodeId}'`);
        break;
      }
    }
  }
  return { ok: true };
}
