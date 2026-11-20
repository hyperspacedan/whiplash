"use client";

import type { EdgeProps } from "@xyflow/react";
import { memo } from "react";
import type { FlowEdge } from "../../../doc/flowStore";
import { EdgeShell } from "./EdgeShell";

/** Data replication (primary → replica): static dotted line, no animation. */
function ReplicationEdgeImpl(props: EdgeProps<FlowEdge>) {
  return <EdgeShell props={props} kind="replication" />;
}

export const ReplicationEdge = memo(ReplicationEdgeImpl);
