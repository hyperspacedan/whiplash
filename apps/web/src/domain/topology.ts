import { z } from "zod";
import { ComponentDefSchema, parseCustomKind, type ComponentDef } from "./componentDefs";
import { ELEMENT_ID, GROUP_KIND, NOTE_KIND } from "./ids";
import { resolveKind } from "./kinds";
import { ROLES } from "./roles";

export { ELEMENT_ID, GROUP_KIND, NOTE_KIND };

/** Notes and groups are annotations: edges may not attach to them. */
export function isConnectableKind(kind: string): boolean {
  return kind !== NOTE_KIND && kind !== GROUP_KIND;
}

export const EDGE_KINDS = ["traffic", "replication"] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

export const NodeDataSchema = z.object({
  label: z.string(),
  rps: z.number().min(0).nullable(),
  capacityRps: z.number().min(0).nullable(),
  replicas: z.number().int().min(1).default(1),
  notes: z.string(),
  text: z.string().optional(),
});
export type NodeData = z.infer<typeof NodeDataSchema>;
export type NodeDataField = keyof NodeData;

export const TopologyNodeSchema = NodeDataSchema.extend({
  id: ELEMENT_ID,
  kind: z.string().min(1),
  role: z.enum(ROLES).nullable(),
  position: z.object({ x: z.number(), y: z.number() }),
  parentId: z.string().nullable().default(null),
  size: z.object({ w: z.number().positive(), h: z.number().positive() }).nullable().optional(),
});
export type TopologyNode = z.infer<typeof TopologyNodeSchema>;

export const TopologyEdgeSchema = z.object({
  id: ELEMENT_ID,
  source: z.string().min(1),
  target: z.string().min(1),
  kind: z.enum(EDGE_KINDS),
  label: z.string().optional(),
});
export type TopologyEdge = z.infer<typeof TopologyEdgeSchema>;

export const TopologySchema = z
  .object({
    version: z.literal(1),
    nodes: z.array(TopologyNodeSchema),
    edges: z.array(TopologyEdgeSchema),
    componentDefs: z.array(ComponentDefSchema).default([]),
  })
  .superRefine((t, ctx) => {
    const defsById = new Map<string, ComponentDef>();
    t.componentDefs.forEach((d, i) => {
      if (defsById.has(d.id)) {
        ctx.addIssue({ code: "custom", path: ["componentDefs", i, "id"], message: `duplicate component definition id '${d.id}'` });
      }
      defsById.set(d.id, d);
    });
    const ids = new Set<string>();
    t.nodes.forEach((n, i) => {
      if (ids.has(n.id)) {
        ctx.addIssue({ code: "custom", path: ["nodes", i, "id"], message: `duplicate node id '${n.id}'` });
      }
      ids.add(n.id);
      if (n.text !== undefined && n.kind !== NOTE_KIND) {
        ctx.addIssue({ code: "custom", path: ["nodes", i, "text"], message: "text is only valid on notes" });
      }
      const resolved = resolveKind(n.kind, defsById);
      if (!resolved) {
        const defId = parseCustomKind(n.kind);
        ctx.addIssue({
          code: "custom",
          path: ["nodes", i, "kind"],
          message: defId !== null ? `references missing component definition '${defId}'` : `unknown kind '${n.kind}'`,
        });
      } else if (resolved.role === null) {
        if (n.role !== null) {
          ctx.addIssue({ code: "custom", path: ["nodes", i, "role"], message: `role must be null for kind '${n.kind}'` });
        }
      } else if (n.role !== resolved.role) {
        ctx.addIssue({
          code: "custom",
          path: ["nodes", i, "role"],
          message: `role '${n.role}' does not match role '${resolved.role}' for kind '${n.kind}'`,
        });
      }
    });
    const kindById = new Map(t.nodes.map((n) => [n.id, n.kind]));
    t.nodes.forEach((n, i) => {
      if (n.parentId === null) return;
      const path = ["nodes", i, "parentId"];
      if (n.kind === GROUP_KIND) {
        ctx.addIssue({ code: "custom", path, message: "groups cannot be nested" });
      } else if (n.parentId === n.id) {
        ctx.addIssue({ code: "custom", path, message: "node cannot be its own parent" });
      } else if (!kindById.has(n.parentId)) {
        ctx.addIssue({ code: "custom", path, message: `references missing node '${n.parentId}'` });
      } else if (kindById.get(n.parentId) !== GROUP_KIND) {
        ctx.addIssue({ code: "custom", path, message: `parent '${n.parentId}' is not a group` });
      }
    });
    const edgeIds = new Set<string>();
    t.edges.forEach((e, i) => {
      if (edgeIds.has(e.id)) {
        ctx.addIssue({ code: "custom", path: ["edges", i, "id"], message: `duplicate edge id '${e.id}'` });
      }
      edgeIds.add(e.id);
      for (const end of ["source", "target"] as const) {
        if (!ids.has(e[end])) {
          ctx.addIssue({ code: "custom", path: ["edges", i, end], message: `references missing node '${e[end]}'` });
        } else if (!isConnectableKind(kindById.get(e[end])!)) {
          ctx.addIssue({ code: "custom", path: ["edges", i, end], message: "notes and groups cannot be connected" });
        }
      }
    });
  });
export type Topology = z.infer<typeof TopologySchema>;

export function parseTopology(
  input: unknown,
): { ok: true; topology: Topology } | { ok: false; error: string } {
  const r = TopologySchema.safeParse(input);
  if (r.success) return { ok: true, topology: r.data };
  const issue = r.error.issues[0];
  const path = issue.path.join(".");
  return { ok: false, error: `${path || "(root)"}: ${issue.message}` };
}
