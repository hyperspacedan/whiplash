"use client";

import { useFlowStore } from "../../hooks/useFlowStore";
import { useBoard } from "../editor/BoardContext";
import { EdgeInspector } from "./EdgeInspector";
import { NodeInspector } from "./NodeInspector";

/** Shows the single selected node or edge (selection comes from the flow store's ephemeral layer). */
export function Inspector({ onEditDef }: { onEditDef: (defId: string) => void }) {
  const { store } = useBoard();
  const { nodes, edges } = useFlowStore(store);
  const selNodes = nodes.filter((n) => n.selected);
  const selEdges = edges.filter((e) => e.selected);

  if (selNodes.length === 1 && selEdges.length === 0) return <NodeInspector key={selNodes[0].id} node={selNodes[0]} onEditDef={onEditDef} />;
  if (selEdges.length === 1 && selNodes.length === 0) return <EdgeInspector key={selEdges[0].id} edge={selEdges[0]} />;
  const many = selNodes.length + selEdges.length > 1;
  return (
    <p data-testid="inspector-empty" className="p-4 text-[13px] text-muted">
      {many ? "Select a single item to inspect" : "Select a component or connection to inspect"}
    </p>
  );
}
