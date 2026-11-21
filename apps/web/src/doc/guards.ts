import * as Y from "yjs";
import { CUSTOM_DELETED_KIND, ComponentDefSchema, type ComponentDef } from "../domain/componentDefs";
import { ELEMENT_ID, NodeDataSchema, TopologyEdgeSchema, type NodeData } from "../domain/topology";
import type { EdgeRecord, Size, XY } from "./board";

/*
 * Validating reads for doc content. A peer can write anything into the shared
 * Y.Doc, so every reader goes through these instead of trusting casts.
 */

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// Plain-JSON values in a Y.Map keep their identity until replaced, so these memos hit on every render.
const defMemo = new WeakMap<object, ComponentDef | null>();
const edgeMemo = new WeakMap<object, EdgeRecord | null>();

/** The def if `value` is a valid ComponentDef, else null. Memoised per object identity. */
export function readDef(value: unknown): ComponentDef | null {
  if (!isObject(value)) return null;
  let def = defMemo.get(value);
  if (def === undefined) {
    const r = ComponentDefSchema.safeParse(value);
    def = r.success ? r.data : null;
    defMemo.set(value, def);
  }
  return def;
}

/** A def lookup that hides invalid defs and defs stored under a key other than their id. */
export function validDefs(map: Y.Map<unknown>): Pick<ReadonlyMap<string, ComponentDef>, "get"> {
  return {
    get(id) {
      const def = readDef(map.get(id));
      return def && def.id === id ? def : undefined;
    },
  };
}

/** The edge record if `value` is a valid one, else null. Memoised per object identity. */
export function readEdge(value: unknown): EdgeRecord | null {
  if (!isObject(value)) return null;
  let edge = edgeMemo.get(value);
  if (edge === undefined) {
    const r = TopologyEdgeSchema.safeParse(value);
    edge = r.success ? r.data : null;
    edgeMemo.set(value, edge);
  }
  return edge;
}

/**
 * The key if it is a valid element id, else null. A peer can store a node
 * under any string, but only element ids can be exported, so canvas and
 * export both skip the rest.
 */
export function readNodeId(key: string): string | null {
  return ELEMENT_ID.safeParse(key).success ? key : null;
}

/** The value if it is a node Y.Map, else null (a peer may store anything under a node id). */
export function readNodeMap(value: unknown): Y.Map<unknown> | null {
  return value instanceof Y.Map ? value : null;
}

export type NodeFields ={ kind: string; position: XY; parentId: string | null; size: Size | null };

/** A node's structural fields with safe fallbacks for anything malformed. */
export function readNodeFields(node: Y.Map<unknown>): NodeFields {
  const kind = node.get("kind");
  const p = node.get("position");
  const parentId = node.get("parentId");
  const s = node.get("size");
  return {
    kind: typeof kind === "string" ? kind : CUSTOM_DELETED_KIND,
    position: isObject(p) && finite(p.x) && finite(p.y) ? { x: p.x, y: p.y } : { x: 0, y: 0 },
    parentId: typeof parentId === "string" ? parentId : null,
    size: isObject(s) && finite(s.w) && finite(s.h) && s.w > 0 && s.h > 0 ? { w: s.w, h: s.h } : null,
  };
}

const DATA_FIELDS = Object.keys(NodeDataSchema.shape) as (keyof NodeData)[];

/**
 * Node data (a Y.Map or plain object) keeping only the fields whose values
 * pass NodeDataSchema's field types; missing or invalid fields get defaults.
 */
export function readNodeData(data: unknown): NodeData {
  const raw = data instanceof Y.Map ? (data.toJSON() as unknown) : data;
  const out: NodeData = { label: "", rps: null, capacityRps: null, replicas: 1, notes: "" };
  if (!isObject(raw)) return out;
  for (const field of DATA_FIELDS) {
    if (raw[field] === undefined) continue;
    const r = NodeDataSchema.shape[field].safeParse(raw[field]);
    if (r.success) (out as Record<string, unknown>)[field] = r.data;
  }
  return out;
}
