import type { EdgeKind } from "../topology";

/** Spec §5.6. Task 2 replaces this with a zod schema. */
export type Patch =
  | { op: "addNode"; ref: string; kind: string; label: string; near?: string; data?: Record<string, unknown> }
  | { op: "addEdge"; source: string; target: string; kind: EdgeKind }
  | { op: "removeEdge"; edgeId: string }
  | {
      op: "updateNodeData";
      nodeId: string;
      field: "label" | "rps" | "capacityRps" | "replicas" | "notes";
      value: string | number | null;
    }
  | { op: "insertBetween"; edgeId: string; kind: string; label: string };
