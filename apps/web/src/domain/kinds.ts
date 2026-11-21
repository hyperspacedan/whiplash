import { getCatalogEntry } from "./catalog";
import { CUSTOM_DELETED_KIND, parseCustomKind, type ComponentDef } from "./componentDefs";
import { GROUP_KIND, NOTE_KIND } from "./ids";
import type { Role } from "./roles";
import type { Shape } from "./shapes";

export type KindVisual =
  | { type: "icon"; icon: string; accent: string }
  | { type: "drawing"; shapes: Shape[] }
  | { type: "deleted" };

export type ResolvedKind = {
  name: string;
  role: Role | null;
  description: string;
  visual: KindVisual;
};

/** Resolve a node kind (catalog, annotation, or custom) to its display and role metadata. */
export function resolveKind(kind: string, defs: Pick<ReadonlyMap<string, ComponentDef>, "get">): ResolvedKind | undefined {
  if (kind === NOTE_KIND) {
    return { name: "Note", role: null, description: "Free-form text annotation.", visual: { type: "icon", icon: "StickyNote", accent: "amber" } };
  }
  if (kind === GROUP_KIND) {
    return { name: "Group", role: null, description: "Container that visually groups nodes.", visual: { type: "icon", icon: "Square", accent: "slate" } };
  }
  if (kind === CUSTOM_DELETED_KIND) {
    return { name: "Custom (deleted)", role: "other", description: "This custom component's definition was deleted.", visual: { type: "deleted" } };
  }
  const defId = parseCustomKind(kind);
  if (defId !== null) {
    const def = defs.get(defId);
    if (!def) return undefined;
    return { name: def.name, role: def.actsLike, description: def.description, visual: { type: "drawing", shapes: def.drawing } };
  }
  const entry = getCatalogEntry(kind);
  if (!entry) return undefined;
  return {
    name: entry.name,
    role: entry.role,
    description: entry.description,
    visual: { type: "icon", icon: entry.icon, accent: entry.accent },
  };
}
