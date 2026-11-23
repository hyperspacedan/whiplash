"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Box, CircleDashed } from "lucide-react";
import { memo } from "react";
import type { FlowNode, FlowNodeData } from "../../../doc/flowStore";
import { ROLE_LABELS } from "../../../domain/roles";
import { DrawingSvg } from "../../../drawing/DrawingSvg";
import { useIssueFlag } from "../../critique/useIssueFlag";
import { EditableLabel } from "./EditableLabel";
import { accentStyle, formatRps, ICONS, visualAccent } from "../visuals";

/** The node's icon chip: a catalog icon, a custom def's drawing, or a dashed chip for a deleted def. */
function KindChip({ visual, name }: Pick<FlowNodeData, "visual" | "name">) {
  if (visual.type === "drawing") {
    return (
      <span className="wl-chip wl-chip-drawing" aria-hidden>
        <DrawingSvg shapes={visual.shapes} size={24} title={name} />
      </span>
    );
  }
  if (visual.type === "deleted") {
    return (
      <span data-testid="node-deleted-chip" className="wl-chip wl-chip-deleted" aria-hidden>
        <CircleDashed size={16} strokeWidth={2} />
      </span>
    );
  }
  const Icon = ICONS[visual.icon] ?? Box;
  return (
    <span className="wl-chip" aria-hidden>
      <Icon size={16} strokeWidth={2} />
    </span>
  );
}

function ComponentNodeImpl({ id, data }: NodeProps<FlowNode>) {
  const { rps, capacityRps, replicas } = data;
  const showLoad = rps !== null || capacityRps !== null;
  const utilisation = rps !== null && capacityRps ? rps / capacityRps : null;
  const over = utilisation !== null && utilisation > 1;
  // Subtitle: the kind's resolved name, or the role when the label already says it.
  const subtitle = data.label.trim() === data.name && data.role ? ROLE_LABELS[data.role] : data.name;
  const flag = useIssueFlag("node", id);

  return (
    <div
      data-testid="node"
      data-kind={data.kind}
      data-stacked={replicas > 1}
      data-flag={flag}
      className="wl-node accent-scope"
      style={accentStyle(visualAccent(data.visual))}
    >
      <Handle id="t" type="target" position={Position.Top} className="wl-handle" />
      <Handle id="l" type="target" position={Position.Left} className="wl-handle" />
      <Handle id="b" type="source" position={Position.Bottom} className="wl-handle" />
      <Handle id="r" type="source" position={Position.Right} className="wl-handle" />

      <div className="flex items-center gap-2.5">
        <KindChip visual={data.visual} name={data.name} />
        <div className="min-w-0 flex-1">
          <EditableLabel nodeId={id} value={data.label} className="truncate text-[13px] font-medium leading-5" />
          <div data-testid="node-subtitle" className="truncate text-[11px] leading-4 text-muted">
            {subtitle}
          </div>
        </div>
        {replicas > 1 && (
          <span
            data-testid="node-replicas"
            title={`${replicas} replicas`}
            className="flex-none self-start rounded-md border border-border bg-surface-2 px-1.5 font-mono text-[11px] leading-5 text-muted"
          >
            ×{replicas}
          </span>
        )}
      </div>

      {showLoad && (
        <div data-testid="node-load" className="mt-2.5 border-t border-border pt-2">
          <div className="flex items-baseline justify-between font-mono text-[11px] leading-4">
            <span className="text-muted">load</span>
            <span>
              <span className={over ? "font-medium text-danger" : undefined}>{formatRps(rps)}</span>
              <span className="text-muted"> / {formatRps(capacityRps)} rps</span>
            </span>
          </div>
          {utilisation !== null && (
            <div className="wl-meter mt-1.5" data-over={over}>
              <span style={{ width: `${Math.min(utilisation, 1) * 100}%` }} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export const ComponentNode = memo(ComponentNodeImpl);
