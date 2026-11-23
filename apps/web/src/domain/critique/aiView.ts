import { CUSTOM_DELETED_KIND } from "../componentDefs";
import { resolveKind } from "../kinds";
import type { Role } from "../roles";
import { GROUP_KIND, NOTE_KIND, type EdgeKind, type Topology } from "../topology";

export type AiComponent = {
  id: string;
  label: string;
  kind: string;
  kindName: string;
  role: Role | null;
  description: string;
  rps: number | null;
  capacityRps: number | null;
  replicas: number;
  notes: string;
  /** Id of the containing group (see `groups`), or null. */
  group: string | null;
};
export type AiConnection = { id: string; source: string; target: string; kind: EdgeKind; label?: string };
export type AiNote = { id: string; text: string; group: string | null };
export type AiGroup = { id: string; label: string };

/** Spec §5.8 "What the AI sees". Never carries drawings or positions. */
export type AiBoardView = {
  title: string;
  components: AiComponent[];
  connections: AiConnection[];
  notes: AiNote[];
  groups: AiGroup[];
};

export function toAiView(topology: Topology, title = "Untitled board"): AiBoardView {
  const defs = new Map(topology.componentDefs.map((d) => [d.id, d]));
  const groupIds = new Set(topology.nodes.filter((n) => n.kind === GROUP_KIND).map((n) => n.id));
  const groupOf = (parentId: string | null) => (parentId !== null && groupIds.has(parentId) ? parentId : null);

  const view: AiBoardView = { title, components: [], connections: [], notes: [], groups: [] };
  for (const n of topology.nodes) {
    if (n.kind === GROUP_KIND) {
      view.groups.push({ id: n.id, label: n.label });
    } else if (n.kind === NOTE_KIND) {
      view.notes.push({ id: n.id, text: n.text ?? "", group: groupOf(n.parentId) });
    } else {
      const resolved = resolveKind(n.kind, defs);
      view.components.push({
        id: n.id,
        label: n.label,
        kind: n.kind,
        kindName: resolved?.name ?? n.kind,
        role: n.role,
        // A deleted custom def has no user description left to share.
        description: n.kind === CUSTOM_DELETED_KIND ? "" : (resolved?.description ?? ""),
        rps: n.rps,
        capacityRps: n.capacityRps,
        replicas: n.replicas,
        notes: n.notes,
        group: groupOf(n.parentId),
      });
    }
  }
  for (const e of topology.edges) {
    view.connections.push({
      id: e.id,
      source: e.source,
      target: e.target,
      kind: e.kind,
      ...(e.label !== undefined ? { label: e.label } : {}),
    });
  }
  return view;
}
