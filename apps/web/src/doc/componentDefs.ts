import { nanoid } from "nanoid";
import type * as Y from "yjs";
import { CUSTOM_DELETED_KIND, ComponentDefSchema, customKind, type ComponentDef } from "../domain/componentDefs";
import { getBoardMaps } from "./board";
import { readNodeMap, validDefs } from "./guards";
import { LOCAL_ORIGIN } from "./origins";

const MAX_NAME = 60;

/**
 * Snapshot of the board's valid component definitions (invalid peer data is
 * skipped). Values are shared, memoised objects: do not mutate.
 */
export function getDefsMap(doc: Y.Doc): ReadonlyMap<string, ComponentDef> {
  const map = getBoardMaps(doc).componentDefs as Y.Map<unknown>;
  const defs = validDefs(map);
  const out = new Map<string, ComponentDef>();
  for (const id of map.keys()) {
    const def = defs.get(id);
    if (def) out.set(id, def);
  }
  return out;
}

/**
 * Create or replace a definition whole. With no id, or an id that no longer
 * exists (e.g. a peer deleted it while it was being edited), a new def with a
 * fresh id is created.
 */
export function saveComponentDef(
  doc: Y.Doc,
  input: Omit<ComponentDef, "id"> & { id?: string },
  origin: unknown = LOCAL_ORIGIN,
): { ok: true; id: string } | { ok: false; error: string } {
  const { componentDefs } = getBoardMaps(doc);
  const id = input.id !== undefined && componentDefs.has(input.id) ? input.id : nanoid();
  const r = ComponentDefSchema.safeParse({ ...input, id });
  if (!r.success) {
    const issue = r.error.issues[0];
    const path = issue.path.join(".");
    return { ok: false, error: `${path || "(root)"}: ${issue.message}` };
  }
  doc.transact(() => componentDefs.set(id, r.data), origin);
  return { ok: true, id };
}

const COPY_SUFFIX = " copy";

/**
 * Copy a definition as "<name> copy", cutting the name (not the suffix) to stay
 * within 60 chars. Returns the new id, or null if `id` is unknown.
 */
export function duplicateComponentDef(doc: Y.Doc, id: string, origin: unknown = LOCAL_ORIGIN): string | null {
  const def = validDefs(getBoardMaps(doc).componentDefs as Y.Map<unknown>).get(id);
  if (!def) return null;
  const name = `${def.name.slice(0, MAX_NAME - COPY_SUFFIX.length).trimEnd()}${COPY_SUFFIX}`;
  const copy = { ...structuredClone(def), id: undefined, name };
  const r = saveComponentDef(doc, copy, origin);
  return r.ok ? r.id : null;
}

/**
 * Delete a definition and, in the same transaction, turn every instance into a
 * `customDeleted` node (label, data and position kept). Returns the number of
 * nodes converted.
 */
export function removeComponentDef(doc: Y.Doc, id: string, origin: unknown = LOCAL_ORIGIN): number {
  const { nodes, componentDefs } = getBoardMaps(doc);
  if (!componentDefs.has(id)) return 0;
  const kind = customKind(id);
  let converted = 0;
  doc.transact(() => {
    componentDefs.delete(id);
    nodes.forEach((value) => {
      const node = readNodeMap(value);
      if (!node || node.get("kind") !== kind) return;
      node.set("kind", CUSTOM_DELETED_KIND);
      converted++;
    });
  }, origin);
  return converted;
}

export function countInstances(doc: Y.Doc, id: string): number {
  const kind = customKind(id);
  let n = 0;
  getBoardMaps(doc).nodes.forEach((node) => {
    if (readNodeMap(node)?.get("kind") === kind) n++;
  });
  return n;
}
