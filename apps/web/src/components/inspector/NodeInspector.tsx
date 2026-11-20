"use client";

import { Trash2 } from "lucide-react";
import type { FlowNode } from "../../doc/flowStore";
import { removeNodes, updateNodeData } from "../../doc/nodes";
import { GROUP_KIND, NOTE_KIND, type NodeDataField } from "../../domain/topology";
import { getKindVisual } from "../canvas/visuals";
import { useBoard } from "../editor/BoardContext";
import { NumberField, TextField } from "./fields";

const RPS_MSG = "Enter a number of 0 or more, or leave blank";

export function NodeInspector({ node }: { node: FlowNode }) {
  const { doc, endGesture } = useBoard();
  const { data, id } = node;
  const visual = getKindVisual(data.kind);
  const isComponent = data.kind !== NOTE_KIND && data.kind !== GROUP_KIND;

  const save = (field: NodeDataField, value: unknown) => {
    endGesture();
    const r = updateNodeData(doc, id, field, value);
    endGesture();
    return r.ok ? null : r.error;
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <h2 className="text-sm font-semibold">{visual.name}</h2>
        <p className="text-xs text-muted">Node properties</p>
      </div>
      {data.kind === NOTE_KIND ? (
        <TextField multiline label="Text" testId="inspector-text" value={data.text ?? ""} onCommit={(v) => save("text", v)} />
      ) : (
        <TextField
          label="Label"
          testId="inspector-label"
          value={data.label}
          onCommit={(v) => {
            const next = v.trim();
            if (!next) return "Label can't be empty";
            // Unchanged after trimming: write nothing, so no empty undo step.
            return next === data.label ? null : save("label", next);
          }}
        />
      )}
      {isComponent && (
        <>
          <NumberField label="Load (rps)" testId="inspector-rps" errorTestId="inspector-error-rps" invalidMessage={RPS_MSG} value={data.rps} onCommit={(v) => save("rps", v)} />
          <NumberField label="Capacity (rps)" testId="inspector-capacity" errorTestId="inspector-error-capacity" invalidMessage={RPS_MSG} value={data.capacityRps} onCommit={(v) => save("capacityRps", v)} />
          <NumberField label="Replicas" testId="inspector-replicas" errorTestId="inspector-error-replicas" invalidMessage="Replicas must be a whole number, 1 or more" value={data.replicas} onCommit={(v) => save("replicas", v)} />
          <TextField multiline label="Notes" testId="inspector-notes" value={data.notes} onCommit={(v) => save("notes", v)} />
        </>
      )}
      <button
        type="button"
        data-testid="inspector-delete"
        onClick={() => {
          endGesture();
          removeNodes(doc, [id]);
          endGesture();
        }}
        className="mt-2 inline-flex items-center justify-center gap-2 rounded-md border border-border-strong px-3 py-1.5 text-[13px] font-medium text-danger hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-brand-soft focus-visible:outline-none"
      >
        <Trash2 size={14} aria-hidden /> Delete
      </button>
    </div>
  );
}
