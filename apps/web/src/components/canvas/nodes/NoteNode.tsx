"use client";

import type { NodeProps } from "@xyflow/react";
import { StickyNote } from "lucide-react";
import { memo, useRef, useState, type KeyboardEvent } from "react";
import type { FlowNode } from "../../../doc/flowStore";
import { updateNodeData } from "../../../doc/nodes";
import { useBoard } from "../../editor/BoardContext";

/**
 * Free-form sticky note. Deliberately has no handles: notes annotate, they don't carry traffic.
 * Double-click edits `text` in place; blur or Ctrl/Cmd+Enter commits, Escape cancels.
 * The only React state is the uncommitted draft (null = not editing).
 */
function NoteNodeImpl({ id, data }: NodeProps<FlowNode>) {
  const { doc, endGesture } = useBoard();
  const [draft, setDraft] = useState<string | null>(null);
  const text = data.text ?? "";

  // Each edit session settles once: Escape/commit set it so a blur fired by unmounting can't re-commit.
  const settledRef = useRef(true);

  const commit = () => {
    if (draft === null || settledRef.current) return;
    settledRef.current = true;
    setDraft(null);
    if (draft !== text) {
      endGesture();
      updateNodeData(doc, id, "text", draft);
      endGesture();
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Keep keys away from React Flow (Backspace/Delete would remove the node).
    e.stopPropagation();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) commit();
    else if (e.key === "Escape") {
      settledRef.current = true;
      setDraft(null);
    }
  };

  return (
    <div
      data-testid="node"
      data-kind="note"
      className="wl-note"
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (draft === null) {
          settledRef.current = false;
          setDraft(text);
        }
      }}
    >
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide opacity-75">
        <StickyNote size={12} strokeWidth={2.25} aria-hidden />
        <span data-testid="node-label" className="truncate">
          {data.label}
        </span>
      </div>
      {draft !== null ? (
        <textarea
          data-testid="note-text-input"
          aria-label="Note text"
          autoFocus
          rows={4}
          className="nodrag nopan nowheel block w-full resize-none rounded border border-brand bg-surface px-1 text-[13px] leading-5 text-foreground outline-none"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={commit}
        />
      ) : text ? (
        <p className="whitespace-pre-wrap break-words text-[13px] leading-5">{text}</p>
      ) : (
        <p className="text-[13px] leading-5 italic opacity-60">Double-click to add text</p>
      )}
    </div>
  );
}

export const NoteNode = memo(NoteNodeImpl);
