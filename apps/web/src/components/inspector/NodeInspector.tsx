"use client";

import { Pencil, Trash2 } from "lucide-react";
import type { FlowNode } from "../../doc/flowStore";
import { removeNodes, updateNodeData } from "../../doc/nodes";
import { CUSTOM_DELETED_KIND, parseCustomKind, type ComponentDef } from "../../domain/componentDefs";
import { ROLE_LABELS } from "../../domain/roles";
import { GROUP_KIND, NOTE_KIND, type NodeDataField } from "../../domain/topology";
import { DrawingSvg } from "../../drawing/DrawingSvg";
import { useComponentDefs } from "../../hooks/useComponentDefs";
import { useBoard } from "../editor/BoardContext";
import { NumberField, TextField } from "./fields";

const RPS_MSG = "Enter a number of 0 or more, or leave blank";

/** Read-only summary of a custom node's definition; editing goes through the component dialog. */
function DefInfo({ def, onEdit }: { def: ComponentDef; onEdit: () => void }) {
  return (
    <section aria-label="Custom component" className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <div className="flex items-center gap-2.5">
        <span className="wl-chip wl-chip-drawing" aria-hidden>
          <DrawingSvg shapes={def.drawing} size={24} title={def.name} />
        </span>
        <div className="min-w-0">
          <p data-testid="inspector-def-name" className="truncate text-[13px] leading-5 font-medium">
            {def.name}
          </p>
          <p className="text-[11px] leading-4 text-muted">Custom component on this board</p>
        </div>
      </div>
      <dl className="grid grid-cols-[76px_1fr] gap-x-2 gap-y-1.5 text-[12px] leading-4">
        <dt className="text-muted">Acts like</dt>
        <dd data-testid="inspector-def-acts-like">{ROLE_LABELS[def.actsLike]}</dd>
        <dt className="text-muted">Description</dt>
        <dd data-testid="inspector-def-description" className={def.description ? "break-words" : "text-muted"}>
          {def.description || "None"}
        </dd>
      </dl>
      <button
        type="button"
        data-testid="inspector-edit-def"
        onClick={onEdit}
        className="inline-flex items-center justify-center gap-2 rounded-md border border-border-strong px-3 py-1.5 text-[13px] font-medium hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-brand-soft focus-visible:outline-none"
      >
        <Pencil size={14} aria-hidden /> Edit component
      </button>
    </section>
  );
}

export function NodeInspector({ node, onEditDef }: { node: FlowNode; onEditDef: (defId: string) => void }) {
  const { doc, endGesture } = useBoard();
  const { data, id } = node;
  const isComponent = data.kind !== NOTE_KIND && data.kind !== GROUP_KIND;
  const defs = useComponentDefs(doc);
  const defId = parseCustomKind(data.kind);
  const def = defId === null ? undefined : defs.find((d) => d.id === defId);
  const defDeleted = data.kind === CUSTOM_DELETED_KIND || (defId !== null && !def);

  const save = (field: NodeDataField, value: unknown) => {
    endGesture();
    const r = updateNodeData(doc, id, field, value);
    endGesture();
    return r.ok ? null : r.error;
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <h2 className="text-sm font-semibold">{data.name}</h2>
        <p className="text-xs text-muted">Node properties</p>
      </div>
      {def && (
        <DefInfo
          def={def}
          onEdit={() => {
            endGesture();
            onEditDef(def.id);
          }}
        />
      )}
      {defDeleted && (
        <p data-testid="inspector-def-deleted" className="text-[12px] leading-4 text-muted">
          This custom component&rsquo;s definition was deleted. The node keeps its label and settings.
        </p>
      )}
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
