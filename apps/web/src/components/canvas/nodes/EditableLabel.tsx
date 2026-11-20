"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { updateNodeData } from "../../../doc/nodes";
import { useBoard } from "../../editor/BoardContext";

/**
 * Node label: double-click to edit in place. Enter/blur commits to the Y.Doc,
 * Escape cancels. The only React state is the uncommitted draft (null = not editing).
 */
export function EditableLabel({ nodeId, value, className }: { nodeId: string; value: string; className?: string }) {
  const { doc, endGesture } = useBoard();
  const [draft, setDraft] = useState<string | null>(null);

  // Each edit session settles once, so a blur fired by unmounting never re-commits after Escape.
  const settledRef = useRef(true);

  const commit = () => {
    if (draft === null || settledRef.current) return;
    settledRef.current = true;
    const next = draft.trim();
    setDraft(null);
    if (next && next !== value) {
      endGesture(); // close any prior step so this commit stands alone
      updateNodeData(doc, nodeId, "label", next);
      endGesture();
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Keep keys away from React Flow (Backspace/Delete would remove the node).
    e.stopPropagation();
    if (e.key === "Enter") commit();
    else if (e.key === "Escape") {
      settledRef.current = true;
      setDraft(null);
    }
  };

  if (draft !== null) {
    return (
      <input
        data-testid="node-label-input"
        aria-label="Node label"
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        className="nodrag nopan w-full rounded border border-brand bg-surface px-1 text-[13px] leading-5 font-medium text-foreground outline-none"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={commit}
      />
    );
  }

  return (
    <div
      data-testid="node-label"
      title="Double-click to rename"
      className={className}
      onDoubleClick={(e) => {
        e.stopPropagation();
        settledRef.current = false;
        setDraft(value);
      }}
    >
      {value}
    </div>
  );
}
