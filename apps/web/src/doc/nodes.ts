import { nanoid } from "nanoid";
import * as Y from "yjs";
import { resolveKind } from "../domain/kinds";
import { GROUP_KIND, NOTE_KIND, NodeDataSchema, type NodeDataField } from "../domain/topology";
import { getBoardMaps, type Size, type XY } from "./board";
import { getDefsMap } from "./componentDefs";
import { readEdge, readNodeFields, readNodeMap } from "./guards";
import { LOCAL_ORIGIN } from "./origins";

const finiteXY = (p: XY) => Number.isFinite(p.x) && Number.isFinite(p.y);
const finiteSize = (s: Size) => Number.isFinite(s.w) && Number.isFinite(s.h);

function validParent(nodes: Y.Map<unknown>, childKind: string, childId: string | null, parentId: string): boolean {
  if (childKind === GROUP_KIND || parentId === childId) return false;
  return readNodeMap(nodes.get(parentId))?.get("kind") === GROUP_KIND;
}

export const DEFAULT_GROUP_SIZE: Size = { w: 320, h: 200 };

/** Build a node Y.Map (not yet integrated into a doc). */
export function createNodeMap(init: {
  kind: string;
  position: XY;
  parentId: string | null;
  size: Size | null;
  data: Record<string, unknown>;
}): Y.Map<unknown> {
  const node = new Y.Map<unknown>();
  node.set("kind", init.kind);
  node.set("position", { ...init.position });
  node.set("parentId", init.parentId);
  node.set("size", init.size ? { ...init.size } : null);
  const data = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(init.data)) data.set(k, v);
  node.set("data", data);
  return node;
}

export function addNode(
  doc: Y.Doc,
  input: { kind: string; position: XY; parentId?: string | null; label?: string; size?: Size },
  origin: unknown = LOCAL_ORIGIN,
): string {
  const { kind } = input;
  let defaultLabel: string;
  let defaultSize: Size | null = null;
  const extra: Record<string, unknown> = {};
  if (kind === NOTE_KIND) {
    defaultLabel = "Note";
    extra.text = "";
  } else if (kind === GROUP_KIND) {
    defaultLabel = "Group";
    defaultSize = { ...DEFAULT_GROUP_SIZE };
  } else {
    const resolved = resolveKind(kind, getDefsMap(doc));
    if (!resolved) throw new Error(`Unknown node kind '${kind}'`);
    defaultLabel = resolved.name;
  }
  if (!finiteXY(input.position)) throw new Error("addNode: position must be finite");
  if (input.size && !finiteSize(input.size)) throw new Error("addNode: size must be finite");
  const { nodes } = getBoardMaps(doc);
  if (input.parentId != null && !validParent(nodes, kind, null, input.parentId)) {
    throw new Error(`addNode: invalid parent '${input.parentId}'`);
  }
  const id = nanoid();
  doc.transact(() => {
    nodes.set(
      id,
      createNodeMap({
        kind,
        position: input.position,
        parentId: input.parentId ?? null,
        size: input.size ?? defaultSize,
        data: {
          label: input.label ?? defaultLabel,
          rps: null,
          capacityRps: null,
          replicas: 1,
          notes: "",
          ...extra,
        },
      }),
    );
  }, origin);
  return id;
}

export function moveNode(doc: Y.Doc, id: string, position: XY, origin: unknown = LOCAL_ORIGIN): void {
  const node = readNodeMap(getBoardMaps(doc).nodes.get(id));
  if (!node || !finiteXY(position)) return;
  doc.transact(() => node.set("position", { x: position.x, y: position.y }), origin);
}

export function updateNodeData(
  doc: Y.Doc,
  id: string,
  field: NodeDataField,
  value: unknown,
  origin: unknown = LOCAL_ORIGIN,
): { ok: true } | { ok: false; error: string } {
  const node = readNodeMap(getBoardMaps(doc).nodes.get(id));
  if (!node) return { ok: false, error: `node '${id}' not found` };
  if (!Object.hasOwn(NodeDataSchema.shape, field)) return { ok: false, error: `unknown field '${String(field)}'` };
  if (value === undefined) return { ok: false, error: "value is required" };
  if (field === "text" && node.get("kind") !== NOTE_KIND) return { ok: false, error: "text is only valid on notes" };
  const r = NodeDataSchema.shape[field].safeParse(value);
  if (!r.success) return { ok: false, error: r.error.issues[0]?.message ?? "invalid value" };
  const data = node.get("data");
  if (!(data instanceof Y.Map)) return { ok: false, error: `node '${id}' has no data map` };
  doc.transact(() => data.set(field, r.data), origin);
  return { ok: true };
}

export function setNodeParent(
  doc: Y.Doc,
  id: string,
  parentId: string | null,
  position: XY,
  origin: unknown = LOCAL_ORIGIN,
): boolean {
  const { nodes } = getBoardMaps(doc);
  const node = readNodeMap(nodes.get(id));
  if (!node || !finiteXY(position)) return false;
  const { kind } = readNodeFields(node);
  if (kind === GROUP_KIND) return false;
  if (parentId !== null && !validParent(nodes, kind, id, parentId)) return false;
  doc.transact(() => {
    node.set("parentId", parentId);
    node.set("position", { x: position.x, y: position.y });
  }, origin);
  return true;
}

export function resizeNode(doc: Y.Doc, id: string, size: Size, origin: unknown = LOCAL_ORIGIN): void {
  const node = readNodeMap(getBoardMaps(doc).nodes.get(id));
  if (!node || !finiteSize(size)) return;
  doc.transact(() => node.set("size", { w: size.w, h: size.h }), origin);
}

export function removeNodes(doc: Y.Doc, ids: string[], origin: unknown = LOCAL_ORIGIN): void {
  const { nodes, edges } = getBoardMaps(doc);
  const doomed = new Set(ids.filter((id) => nodes.has(id)));
  if (doomed.size === 0) return;
  doc.transact(() => {
    // Free surviving children of removed groups at absolute positions.
    nodes.forEach((value, childId) => {
      const child = readNodeMap(value);
      if (!child || doomed.has(childId)) return;
      const { parentId, position: pos } = readNodeFields(child);
      if (parentId === null || !doomed.has(parentId)) return;
      const parent = readNodeMap(nodes.get(parentId));
      const parentPos = parent ? readNodeFields(parent).position : { x: 0, y: 0 };
      child.set("position", { x: pos.x + parentPos.x, y: pos.y + parentPos.y });
      child.set("parentId", null);
    });
    for (const [edgeId, value] of [...edges.entries()]) {
      const e = readEdge(value);
      // Invalid records from a peer are left for their owner; they never render or export.
      if (e && (doomed.has(e.source) || doomed.has(e.target))) edges.delete(edgeId);
    }
    for (const id of doomed) nodes.delete(id);
  }, origin);
}
