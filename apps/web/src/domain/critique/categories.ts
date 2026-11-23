export const CATEGORIES = [
  "spof",
  "unbounded_traffic",
  "cycle",
  "over_capacity",
  "latency",
  "data_consistency",
  "security",
  "observability",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const SEVERITIES = ["high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

const RANK: Record<Severity, number> = { high: 3, medium: 2, low: 1 };

export function severityRank(s: Severity): number {
  return RANK[s];
}
