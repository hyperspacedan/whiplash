"use client";

import type { EdgeProps } from "@xyflow/react";
import { memo } from "react";
import type { FlowEdge } from "../../../doc/flowStore";
import { EdgeShell } from "./EdgeShell";

/** Request traffic: dashes flow source → target (CSS `wl-dash-flow`, off under reduced motion). */
function TrafficEdgeImpl(props: EdgeProps<FlowEdge>) {
  return <EdgeShell props={props} kind="traffic" />;
}

export const TrafficEdge = memo(TrafficEdgeImpl);
