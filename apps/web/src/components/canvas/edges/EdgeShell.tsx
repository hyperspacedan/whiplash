"use client";

import { BaseEdge, EdgeLabelRenderer, getBezierPath, useInternalNode, type EdgeProps, type InternalNode } from "@xyflow/react";
import type { EdgeKind } from "../../../domain/topology";
import type { FlowEdge } from "../../../doc/flowStore";
import { floatingAnchors, type Rect } from "./floating";

export const MARKER_ID = "wl-arrow";
export const MARKER_SELECTED_ID = "wl-arrow-selected";

function rectOf(n: InternalNode | undefined): Rect | null {
  const w = n?.measured.width;
  const h = n?.measured.height;
  if (!n || !w || !h) return null;
  return { ...n.internals.positionAbsolute, width: w, height: h };
}

/**
 * Shared edge renderer: picks facing sides of the two nodes (so layouts in any
 * direction read cleanly), draws a bezier via BaseEdge, and carries the DOM
 * contract (`data-testid="edge"`, `data-edge-kind`).
 */
export function EdgeShell({ props, kind }: { props: EdgeProps<FlowEdge>; kind: EdgeKind }) {
  const { id, source, target, selected, data } = props;
  const s = rectOf(useInternalNode(source));
  const t = rectOf(useInternalNode(target));
  const anchors =
    s && t
      ? floatingAnchors(s, t)
      : {
          sourceX: props.sourceX,
          sourceY: props.sourceY,
          sourcePosition: props.sourcePosition,
          targetX: props.targetX,
          targetY: props.targetY,
          targetPosition: props.targetPosition,
        };
  const [path, labelX, labelY] = getBezierPath(anchors);
  const label = data?.label;

  return (
    <g data-testid="edge" data-edge-kind={kind}>
      <BaseEdge
        id={id}
        path={path}
        className={`wl-edge-path wl-${kind}`}
        markerEnd={`url(#${selected ? MARKER_SELECTED_ID : MARKER_ID})`}
        interactionWidth={22}
      />
      {label ? (
        <EdgeLabelRenderer>
          <div
            data-testid="edge-label"
            className="wl-edge-label nodrag nopan"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </g>
  );
}

/** One-off SVG defs for the arrowheads; edges reference them by id. */
export function EdgeMarkers() {
  return (
    <svg aria-hidden width="0" height="0" style={{ position: "absolute" }}>
      <defs>
        {[
          [MARKER_ID, "wl-marker"],
          [MARKER_SELECTED_ID, "wl-marker-selected"],
        ].map(([markerId, cls]) => (
          <marker
            key={markerId}
            id={markerId}
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            markerUnits="userSpaceOnUse"
            orient="auto-start-reverse"
          >
            <path d="M 1 1.5 L 9 5 L 1 8.5 Z" className={cls} strokeLinejoin="round" />
          </marker>
        ))}
      </defs>
    </svg>
  );
}
