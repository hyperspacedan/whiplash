import type { Category } from "./categories";

/** Stable identity of an issue: the category plus its sorted, de-duplicated node ids. */
export function fingerprint(category: Category, nodeIds: readonly string[]): string {
  return `${category}:${[...new Set(nodeIds)].sort().join(",")}`;
}
