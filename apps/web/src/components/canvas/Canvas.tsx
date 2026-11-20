"use client";

import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  type EdgeTypes,
  type NodeTypes,
  type OnSelectionChangeParams,
} from "@xyflow/react";
import { useCallback, useState } from "react";
import type { FlowNode } from "../../doc/flowStore";
import { useFlowStore } from "../../hooks/useFlowStore";
import { useBoard } from "../editor/BoardContext";
import { ReplicationEdge } from "./edges/ReplicationEdge";
import { TrafficEdge } from "./edges/TrafficEdge";
import { ComponentNode } from "./nodes/ComponentNode";
import { GroupNode } from "./nodes/GroupNode";
import { NoteNode } from "./nodes/NoteNode";
import { ACCENTS, getKindVisual } from "./visuals";

const nodeTypes: NodeTypes = { component: ComponentNode, note: NoteNode, group: GroupNode };
const edgeTypes: EdgeTypes = { traffic: TrafficEdge, replication: ReplicationEdge };
const DELETE_KEYS = ["Delete", "Backspace"];
const FIT_VIEW_OPTIONS = { maxZoom: 1, padding: 0.2 };
const PRO_OPTIONS = { hideAttribution: false };

/** MiniMap applies this as an inline `fill`, so `light-dark()` follows the colour scheme. */
function minimapColor(node: FlowNode): string {
  if (node.type === "group") return "transparent";
  if (node.type === "note") return "light-dark(#fcd34d, #a16207)";
  const a = ACCENTS[getKindVisual(node.data.kind).accent] ?? ACCENTS.zinc;
  return `light-dark(${a.light}, ${a.dark})`;
}

/**
 * Controlled React Flow bound to the Y.Doc-backed flow store: every change is
 * routed into the store, which writes the doc (or its ephemeral layer).
 */
export function Canvas() {
  const { store } = useBoard();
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
  const onConnectStart = useCallback(() => setConnecting(true), []);
  const onConnectEnd = useCallback(() => setConnecting(false), []);

  return (
    <div className="relative h-full w-full" data-testid="canvas">
      <ReactFlow<FlowNode>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={store.onNodesChange}
        onEdgesChange={store.onEdgesChange}
        onConnect={store.onConnect}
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
      </ReactFlow>
    </div>
  );
}
