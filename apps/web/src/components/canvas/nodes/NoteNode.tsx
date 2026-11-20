"use client";

import type { NodeProps } from "@xyflow/react";
import { StickyNote } from "lucide-react";
import { memo } from "react";
import type { FlowNode } from "../../../doc/flowStore";

/** Free-form sticky note. Deliberately has no handles: notes annotate, they don't carry traffic. */
function NoteNodeImpl({ data }: NodeProps<FlowNode>) {
  const text = data.text ?? "";
  return (
    <div data-testid="node" data-kind="note" className="wl-note">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide opacity-75">
        <StickyNote size={12} strokeWidth={2.25} aria-hidden />
        <span data-testid="node-label" className="truncate">
          {data.label}
        </span>
      </div>
      {text ? (
        <p className="whitespace-pre-wrap break-words text-[13px] leading-5">{text}</p>
      ) : (
        <p className="text-[13px] leading-5 italic opacity-60">Empty note</p>
      )}
    </div>
  );
}

export const NoteNode = memo(NoteNodeImpl);
