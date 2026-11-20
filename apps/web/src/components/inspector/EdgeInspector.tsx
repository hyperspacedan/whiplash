"use client";

import { Trash2 } from "lucide-react";
import { useId } from "react";
import type { FlowEdge } from "../../doc/flowStore";
import { removeEdges, setEdgeKind, setEdgeLabel } from "../../doc/edges";
import { EDGE_KINDS, type EdgeKind } from "../../domain/topology";
import { useBoard } from "../editor/BoardContext";
import { Field, TextField } from "./fields";

const KIND_LABELS: Record<EdgeKind, string> = { traffic: "Traffic", replication: "Replication" };

export function EdgeInspector({ edge }: { edge: FlowEdge }) {
  const { doc, endGesture } = useBoard();
  const commit = (fn: () => void) => {
    endGesture();
    fn();
    endGesture();
  };
  const kindId = useId();
  const kind = edge.data?.kind ?? "traffic";

  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <h2 className="text-sm font-semibold">Connection</h2>
        <p className="text-xs text-muted">Edge properties</p>
      </div>
      <Field label="Kind" htmlFor={kindId}>
        <select
          id={kindId}
          data-testid="edge-inspector-kind"
          value={kind}
          onChange={(e) => {
            const k = e.target.value as EdgeKind;
            commit(() => setEdgeKind(doc, edge.id, k));
          }}
          onKeyDown={(e) => e.stopPropagation()}
          className="w-full rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-[13px] leading-5 text-foreground outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
        >
          {EDGE_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </Field>
      <TextField
        label="Label"
        testId="edge-inspector-label"
        value={edge.data?.label ?? ""}
        onCommit={(v) => {
          const next = v.trim();
          // Unchanged after trimming: write nothing, so no empty undo step.
          if (next !== (edge.data?.label ?? "")) commit(() => setEdgeLabel(doc, edge.id, next));
        }}
      />
      <button
        type="button"
        data-testid="inspector-delete"
        onClick={() => commit(() => removeEdges(doc, [edge.id]))}
        className="mt-2 inline-flex items-center justify-center gap-2 rounded-md border border-border-strong px-3 py-1.5 text-[13px] font-medium text-danger hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-brand-soft focus-visible:outline-none"
      >
        <Trash2 size={14} aria-hidden /> Delete
      </button>
    </div>
  );
}
