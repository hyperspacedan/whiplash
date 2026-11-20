"use client";

import { NodeResizer, type NodeProps, type OnResizeEnd } from "@xyflow/react";
import { SquareDashed } from "lucide-react";
import { memo, useCallback } from "react";
import { getBoardMaps, type XY } from "../../../doc/board";
import type { FlowNode } from "../../../doc/flowStore";
import { moveNode, resizeNode } from "../../../doc/nodes";
import { LOCAL_ORIGIN } from "../../../doc/origins";
import { useBoard } from "../../editor/BoardContext";

export const GROUP_MIN_SIZE = { w: 160, h: 100 };

/**
 * Resizable container rendered behind its children (zIndex −1 from the store).
 * Live resize is previewed through the store's ephemeral layer; the final size
 * is committed to the doc once, on resize end.
 */
function GroupNodeImpl({ id, data, selected }: NodeProps<FlowNode>) {
  const { doc } = useBoard();

  const onResizeEnd = useCallback<OnResizeEnd>(
    (_event, p) => {
      doc.transact(() => {
        const pos = getBoardMaps(doc).nodes.get(id)?.get("position") as XY | undefined;
        if (pos && (pos.x !== p.x || pos.y !== p.y)) moveNode(doc, id, { x: p.x, y: p.y });
        resizeNode(doc, id, { w: Math.round(p.width), h: Math.round(p.height) });
      }, LOCAL_ORIGIN); // nested ops inherit the outer origin, so it must be the undoable one
    },
    [doc, id],
  );

  return (
    <>
      <NodeResizer
        isVisible={!!selected}
        minWidth={GROUP_MIN_SIZE.w}
        minHeight={GROUP_MIN_SIZE.h}
        onResizeEnd={onResizeEnd}
      />
      <div data-testid="node" data-kind="group" className="wl-group">
        <div className="wl-group-label">
          <SquareDashed size={12} strokeWidth={2.25} aria-hidden className="flex-none" />
          <span data-testid="node-label" className="truncate">
            {data.label}
          </span>
        </div>
      </div>
    </>
  );
}

export const GroupNode = memo(GroupNodeImpl);
