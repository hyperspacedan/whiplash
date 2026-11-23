import type * as Y from "yjs";
import { validatePatches, type Patch } from "../domain/critique/patches";
import { placeNode } from "../domain/critique/placement";
import type { Topology, TopologyNode } from "../domain/topology";
import type { XY } from "./board";
import { readIssues, setIssueStatus } from "./critiques";
import { addEdge, removeEdges } from "./edges";
import { addNode, updateNodeData } from "./nodes";
import { FIX_ORIGIN } from "./origins";
import { docToTopology } from "./topology";
import type { GestureController } from "./undo";

export type ApplyFixResult = { ok: true; createdNodeIds: string[] } | { ok: false; reason: "stale"; detail: string };

const ORIGIN: XY = { x: 0, y: 0 };

/** A node's position on the board (group children are stored relative to their group). */
function absolute(topology: Topology, n: TopologyNode): XY {
  const parent = n.parentId === null ? undefined : topology.nodes.find((p) => p.id === n.parentId);
  return parent ? { x: n.position.x + parent.position.x, y: n.position.y + parent.position.y } : n.position;
}

/** Design §4.7 placement of an inserted node: in a shared group if both endpoints share one. */
function insertPlacement(topology: Topology, a: TopologyNode, b: TopologyNode): { position: XY; parentId: string | null } {
  if (a.parentId === b.parentId) {
    const mid = { x: (a.position.x + b.position.x) / 2, y: (a.position.y + b.position.y) / 2 };
    return { position: placeNode(topology, mid, a.parentId), parentId: a.parentId };
  }
  const pa = absolute(topology, a);
  const pb = absolute(topology, b);
  const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
  return { position: placeNode(topology, mid, null), parentId: null };
}

/**
 * Design §4.7: applies a fix as one undo step. It closes the previous step (flushing coalesced
 * drag ticks), re-validates against the current doc, and writes nothing if the fix is stale.
 * `resolveFingerprint` marks an issue without the `rule` source resolved afterwards, in a
 * separate non-undoable write; rule issues are left to the reconciler.
 */
export function applyFix(
  doc: Y.Doc,
  patches: Patch[],
  gestures: Pick<GestureController, "endGesture">,
  opts: { resolveFingerprint?: string } = {},
): ApplyFixResult {
  gestures.endGesture();
  const initial = docToTopology(doc);
  const valid = validatePatches(initial, patches);
  if (!valid.ok) return { ok: false, reason: "stale", detail: valid.reason };

  const createdNodeIds: string[] = [];
  const refs = new Map<string, string>();
  const resolve = (id: string) => refs.get(id) ?? id;

  doc.transact(() => {
    // Re-read after every node we add so later placements avoid the new nodes too.
    let topology = initial;
    const nodeById = (id: string) => topology.nodes.find((n) => n.id === id)!;
    const add = (kind: string, label: string, at: { position: XY; parentId: string | null }) => {
      const id = addNode(doc, { kind, label, position: at.position, parentId: at.parentId }, FIX_ORIGIN);
      createdNodeIds.push(id);
      return id;
    };

    for (const p of patches) {
      switch (p.op) {
        case "addNode": {
          const near = p.near === undefined ? undefined : nodeById(p.near);
          const parentId = near ? near.parentId : null;
          const id = add(p.kind, p.label, { position: placeNode(topology, near ? near.position : ORIGIN, parentId), parentId });
          refs.set(p.ref, id);
          for (const [field, value] of Object.entries(p.data ?? {})) {
            // Safe: PatchSchema's strict `data` object only admits rps, capacityRps, replicas and notes.
            if (value !== undefined) updateNodeData(doc, id, field as keyof NonNullable<typeof p.data>, value, FIX_ORIGIN);
          }
          topology = docToTopology(doc);
          break;
        }
        case "addEdge":
          // null means the edge already exists: nothing to do.
          addEdge(doc, { source: resolve(p.source), target: resolve(p.target), kind: p.kind }, FIX_ORIGIN);
          break;
        case "removeEdge":
          removeEdges(doc, [p.edgeId], FIX_ORIGIN);
          break;
        case "updateNodeData":
          updateNodeData(doc, p.nodeId, p.field, p.value, FIX_ORIGIN);
          break;
        case "insertBetween": {
          const edge = topology.edges.find((e) => e.id === p.edgeId)!;
          const id = add(p.kind, p.label, insertPlacement(topology, nodeById(edge.source), nodeById(edge.target)));
          removeEdges(doc, [edge.id], FIX_ORIGIN);
          addEdge(doc, { source: edge.source, target: id, kind: edge.kind }, FIX_ORIGIN);
          addEdge(doc, { source: id, target: edge.target, kind: edge.kind }, FIX_ORIGIN);
          topology = docToTopology(doc);
          break;
        }
      }
    }
  }, FIX_ORIGIN);
  gestures.endGesture();

  const fp = opts.resolveFingerprint;
  if (fp !== undefined) {
    const issue = readIssues(doc).get(fp);
    if (issue && !issue.sources.includes("rule")) setIssueStatus(doc, fp, "resolved");
  }
  return { ok: true, createdNodeIds };
}

export type ApplyIssueFixResult = ApplyFixResult | { ok: false; reason: "closed" };

/**
 * The card's Fix: re-reads the issue from the doc and applies its stored fix only while the issue
 * is open, so a second click (or a click on a card that is leaving) never applies it twice. The
 * caller reconciles right after an `ok` result so a rule issue's status updates at once.
 */
export function applyIssueFix(
  doc: Y.Doc,
  fingerprint: string,
  gestures: Pick<GestureController, "endGesture">,
): ApplyIssueFixResult {
  const issue = readIssues(doc).get(fingerprint);
  if (!issue || issue.status !== "open" || !issue.fix) return { ok: false, reason: "closed" };
  return applyFix(doc, issue.fix, gestures, { resolveFingerprint: fingerprint });
}
