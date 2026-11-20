"use client";

import { NodeResizer, type NodeProps, type OnResizeEnd } from "@xyflow/react";
import { SquareDashed } from "lucide-react";
import { memo, useCallback } from "react";
import type { FlowNode } from "../../../doc/flowStore";
import { resizeNode } from "../../../doc/nodes";
import { EditableLabel } from "./EditableLabel";
import { useBoard } from "../../editor/BoardContext";

export const GROUP_MIN_SIZE = { w: 160, h: 100 };

/**
 * Resizable container rendered behind its children (zIndex −1 from the store).
 * During a resize, React Flow's position changes (the group's own when dragging
 * a top/left edge, plus compensating ones for its children) stream into the doc
 * exactly like node drags; the size is previewed in the store's ephemeral layer
 * and committed to the doc once, on resize end.
 */
function GroupNodeImpl({ id, data, selected }: NodeProps<FlowNode>) {
  const { doc, beginContinuousGesture, endContinuousGesture } = useBoard();

  // A resize is one continuous gesture: one undo step however long the pointer pauses.
  const onResizeStart = useCallback(() => beginContinuousGesture(), [beginContinuousGesture]);
  const onResizeEnd = useCallback<OnResizeEnd>(
    (_event, p) => {
      resizeNode(doc, id, { w: Math.round(p.width), h: Math.round(p.height) });
      endContinuousGesture();
    },
    [doc, id, endContinuousGesture],
  );

  return (
    <>
      <NodeResizer
        isVisible={!!selected}
        minWidth={GROUP_MIN_SIZE.w}
        minHeight={GROUP_MIN_SIZE.h}
        onResizeStart={onResizeStart}
        onResizeEnd={onResizeEnd}
      />
      <div data-testid="node" data-kind="group" className="wl-group">
        <div className="wl-group-label">
          <SquareDashed size={12} strokeWidth={2.25} aria-hidden className="flex-none" />
          <EditableLabel nodeId={id} value={data.label} className="truncate" />
        </div>
      </div>
    </>
  );
}

export const GroupNode = memo(GroupNodeImpl);
