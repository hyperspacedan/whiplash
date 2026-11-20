import type { InternalNode, XYPosition } from "@xyflow/react";

type GetInternalNode = (id: string) => InternalNode | undefined;

/**
 * Topmost group (last in snapshot order) whose absolute bounds contain `point`,
 * ignoring `excludeId`. Groups never nest, so absolute geometry is all we need.
 */
export function findGroupAt(
  groupIds: readonly string[],
  getInternalNode: GetInternalNode,
  point: XYPosition,
  excludeId?: string,
): { id: string; origin: XYPosition } | null {
  for (let i = groupIds.length - 1; i >= 0; i--) {
    if (groupIds[i] === excludeId) continue;
    const g = getInternalNode(groupIds[i]);
    if (!g) continue;
    const { x, y } = g.internals.positionAbsolute;
    const w = g.measured.width ?? g.width ?? 0;
    const h = g.measured.height ?? g.height ?? 0;
    if (point.x >= x && point.x <= x + w && point.y >= y && point.y <= y + h) {
      return { id: g.id, origin: { x, y } };
    }
  }
  return null;
}
