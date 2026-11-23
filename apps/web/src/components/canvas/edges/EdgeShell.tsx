"use client";

import { BaseEdge, EdgeLabelRenderer, getBezierPath, useInternalNode, type EdgeProps, type InternalNode } from "@xyflow/react";
import type { EdgeKind } from "../../../domain/topology";
import type { FlowEdge } from "../../../doc/flowStore";
import { useIssueFlag } from "../../critique/useIssueFlag";
import { floatingAnchors, type Rect } from "./floating";

function rectOf(n: InternalNode | undefined): Rect | null {
  const w = n?.measured.width;
  const h = n?.measured.height;
  if (!n || !w || !h) return null;
  return { ...n.internals.positionAbsolute, width: w, height: h };
}

/**
 * Shared edge renderer: picks facing sides of the two nodes (so layouts in any
 * direction read cleanly), draws a bezier via BaseEdge, and carries the DOM
 * contract (`data-testid="edge"`, `data-edge-kind`, `data-flag` from the critique store).
 */
export function EdgeShell({ props, kind }: { props: EdgeProps<FlowEdge>; kind: EdgeKind }) {
  const { id, source, target, data } = props;
  const s = rectOf(useInternalNode(source));
  const t = rectOf(useInternalNode(target));
  const flag = useIssueFlag("edge", id);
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
  // Each edge owns its arrowhead: marker content is styled from where it is
  // defined, so `.react-flow__edge:hover/.selected .wl-marker` tracks the stroke.
  const markerId = `wl-arrow-${id}`;

  return (
    <g data-testid="edge" data-edge-kind={kind} data-flag={flag}>
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 10 10"
          refX="8.5"
          refY="5"
          markerWidth="9"
          markerHeight="9"
          markerUnits="userSpaceOnUse"
          orient="auto-start-reverse"
        >
          <path d="M 1 1.5 L 9 5 L 1 8.5 Z" className="wl-marker" strokeLinejoin="round" />
        </marker>
      </defs>
      <BaseEdge
        id={id}
        path={path}
        className={`wl-edge-path wl-${kind}`}
        markerEnd={`url(#${markerId})`}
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
