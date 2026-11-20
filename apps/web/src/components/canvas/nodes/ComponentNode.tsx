"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import { memo } from "react";
import type { FlowNode } from "../../../doc/flowStore";
import { ROLE_LABELS } from "../../../domain/roles";
import { EditableLabel } from "./EditableLabel";
import { accentStyle, formatRps, getKindVisual } from "../visuals";

function ComponentNodeImpl({ id, data }: NodeProps<FlowNode>) {
  const visual = getKindVisual(data.kind);
  const Icon = visual.icon;
  const { rps, capacityRps, replicas } = data;
  const showLoad = rps !== null || capacityRps !== null;
  const utilisation = rps !== null && capacityRps ? rps / capacityRps : null;
  const over = utilisation !== null && utilisation > 1;
  // Subtitle: the catalog type, or the role when the label already says the type.
  const subtitle = data.label.trim() === visual.name && data.role ? ROLE_LABELS[data.role] : visual.name;

  return (
    <div
      data-testid="node"
      data-kind={data.kind}
      data-stacked={replicas > 1}
      className="wl-node accent-scope"
      style={accentStyle(visual.accent)}
    >
      <Handle id="t" type="target" position={Position.Top} className="wl-handle" />
      <Handle id="l" type="target" position={Position.Left} className="wl-handle" />
      <Handle id="b" type="source" position={Position.Bottom} className="wl-handle" />
      <Handle id="r" type="source" position={Position.Right} className="wl-handle" />

      <div className="flex items-center gap-2.5">
        <span className="wl-chip" aria-hidden>
          <Icon size={16} strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <EditableLabel nodeId={id} value={data.label} className="truncate text-[13px] font-medium leading-5" />
          <div className="truncate text-[11px] leading-4 text-muted">{subtitle}</div>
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
