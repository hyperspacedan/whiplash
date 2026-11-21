"use client";

import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type EdgeTypes,
  type NodeTypes,
  type OnBeforeDelete,
  type OnNodeDrag,
  type OnSelectionChangeParams,
  type SelectionDragHandler,
} from "@xyflow/react";
import { useCallback, useState } from "react";
import type { FlowNode } from "../../doc/flowStore";
import { setNodeParent } from "../../doc/nodes";
import { useFlowStore } from "../../hooks/useFlowStore";
import { useCursorPublisher } from "../../presence/usePresence";
import { useBoard } from "../editor/BoardContext";
import { RemoteCursors } from "../presence/RemoteCursors";
import { findGroupAt } from "./groupHit";
import { ReplicationEdge } from "./edges/ReplicationEdge";
import { TrafficEdge } from "./edges/TrafficEdge";
import { ComponentNode } from "./nodes/ComponentNode";
import { GroupNode } from "./nodes/GroupNode";
import { NoteNode } from "./nodes/NoteNode";
import { ACCENTS, visualAccent } from "./visuals";

const nodeTypes: NodeTypes = { component: ComponentNode, note: NoteNode, group: GroupNode };
const edgeTypes: EdgeTypes = { traffic: TrafficEdge, replication: ReplicationEdge };
const DELETE_KEYS = ["Delete", "Backspace"];
const FIT_VIEW_OPTIONS = { maxZoom: 1, padding: 0.2 };
const PRO_OPTIONS = { hideAttribution: false };

/** MiniMap applies this as an inline `fill`, so `light-dark()` follows the colour scheme. */
function minimapColor(node: FlowNode): string {
  if (node.type === "group") return "transparent";
  if (node.type === "note") return "light-dark(#fcd34d, #a16207)";
  const a = ACCENTS[visualAccent(node.data.visual)];
  return `light-dark(${a.light}, ${a.dark})`;
}

/**
 * Controlled React Flow bound to the Y.Doc-backed flow store: every change is
 * routed into the store, which writes the doc (or its ephemeral layer).
 */
export function Canvas() {
  const { doc, store, endGesture, beginContinuousGesture, endContinuousGesture } = useBoard();
  const { getInternalNode } = useReactFlow();
  const { nodes, edges } = useFlowStore(store);
  // Per-user UI state only: reveals all handles while dragging a connection.
  const [connecting, setConnecting] = useState(false);

  const onSelectionChange = useCallback(
    ({ nodes: n, edges: e }: OnSelectionChangeParams) =>
      store.setSelection(
        n.map((x) => x.id),
        e.map((x) => x.id),
      ),
    [store],
  );
  // A drag is one continuous gesture: one undo step however long the pointer pauses.
  const onDragStart = useCallback(() => beginContinuousGesture(), [beginContinuousGesture]);
  // Re-parent each dragged node by where its centre landed (groups never move between parents).
  const finishDrag = useCallback(
    (dragged: FlowNode[]) => {
      const nodes = store.getSnapshot().nodes;
      const groupIds = nodes.filter((n) => n.type === "group").map((n) => n.id);
      for (const d of dragged) {
        const current = nodes.find((n) => n.id === d.id);
        if (!current || current.type === "group") continue;
        const internal = getInternalNode(d.id);
        if (!internal) continue;
        const abs = internal.internals.positionAbsolute;
        const centre = {
          x: abs.x + (internal.measured.width ?? internal.width ?? 0) / 2,
          y: abs.y + (internal.measured.height ?? internal.height ?? 0) / 2,
        };
        const hit = findGroupAt(groupIds, getInternalNode, centre, d.id);
        if ((hit?.id ?? null) === (current.parentId ?? null)) continue;
        setNodeParent(doc, d.id, hit?.id ?? null, hit ? { x: abs.x - hit.origin.x, y: abs.y - hit.origin.y } : abs);
      }
      endContinuousGesture(); // after any re-parent, so the whole drag is one step
    },
    [doc, store, getInternalNode, endContinuousGesture],
  );
  const onNodeDragStop = useCallback<OnNodeDrag<FlowNode>>((_e, _n, dragged) => finishDrag(dragged), [finishDrag]);
  const onSelectionDragStop = useCallback<SelectionDragHandler<FlowNode>>((_e, dragged) => finishDrag(dragged), [finishDrag]);

  // React Flow's delete cascades to the children of a deleted group; keep only
  // what the user selected (children survive, freed in place by removeNodes).
  const onBeforeDelete = useCallback<OnBeforeDelete<FlowNode>>(
    async ({ nodes, edges }) => {
      endGesture(); // the delete never merges into the previous step
      const ids = new Set(nodes.map((n) => n.id));
      const kept = nodes.filter((n) => n.selected || !n.parentId || !ids.has(n.parentId));
      const keptIds = new Set(kept.map((n) => n.id));
      return {
        nodes: kept,
        edges: edges.filter((e) => e.selected || keptIds.has(e.source) || keptIds.has(e.target)),
      };
    },
    [endGesture],
  );
  // Fires once after both the edge and the node removal batches: one undo step.
  const onDelete = useCallback(() => endGesture(), [endGesture]);
  const onConnect = useCallback<typeof store.onConnect>(
    (c) => {
      endGesture();
      store.onConnect(c);
      endGesture();
    },
    [store, endGesture],
  );
  const onConnectStart = useCallback(() => setConnecting(true), []);
  const onConnectEnd = useCallback(() => setConnecting(false), []);

  const { onPointerMove, onPointerLeave } = useCursorPublisher();

  return (
    <div className="relative h-full w-full" data-testid="canvas" onPointerMove={onPointerMove} onPointerLeave={onPointerLeave}>
      <ReactFlow<FlowNode>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={store.onNodesChange}
        onEdgesChange={store.onEdgesChange}
        onBeforeDelete={onBeforeDelete}
        onDelete={onDelete}
        onConnect={onConnect}
        onNodeDragStart={onDragStart}
        onNodeDragStop={onNodeDragStop}
        onSelectionDragStart={onDragStart}
        onSelectionDragStop={onSelectionDragStop}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        onSelectionChange={onSelectionChange}
        deleteKeyCode={DELETE_KEYS}
        fitView
        fitViewOptions={FIT_VIEW_OPTIONS}
        minZoom={0.2}
        maxZoom={2}
        colorMode="system"
        proOptions={PRO_OPTIONS}
        className={connecting ? "wl-connecting" : undefined}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.4} />
        <Controls showInteractive={false} />
        <MiniMap<FlowNode>
          pannable
          zoomable
          nodeColor={minimapColor}
          nodeBorderRadius={4}
          ariaLabel="Board overview"
        />
        <RemoteCursors />
      </ReactFlow>
    </div>
  );
}
