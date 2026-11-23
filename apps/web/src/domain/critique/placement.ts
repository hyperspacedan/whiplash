import type { Topology } from "../topology";

export const DEFAULT_NODE_SIZE = { w: 180, h: 64 } as const;
const OFFSET_X = 220;
const STEP_Y = 140;
const MARGIN = 16;
const TRIES = 10;

/**
 * Design §4.7 placement: start 220 px right of `anchor`, then step down 140 px while the new
 * node's default-size box (plus a 16 px margin) overlaps a sibling (same `parentId`). After 10
 * candidates it gives up and returns the last one. Positions are in the parent's coordinate space.
 */
export function placeNode(topology: Topology, anchor: { x: number; y: number }, parentId: string | null): { x: number; y: number } {
  const { w, h } = DEFAULT_NODE_SIZE;
  const siblings = topology.nodes
    .filter((n) => n.parentId === parentId)
    .map((n) => ({ x: n.position.x, y: n.position.y, w: n.size?.w ?? DEFAULT_NODE_SIZE.w, h: n.size?.h ?? DEFAULT_NODE_SIZE.h }));
  const free = (x: number, y: number) =>
    !siblings.some((b) => x < b.x + b.w + MARGIN && x + w + MARGIN > b.x && y < b.y + b.h + MARGIN && y + h + MARGIN > b.y);

  const x = anchor.x + OFFSET_X;
  let y = anchor.y;
  for (let i = 0; i < TRIES; i++) {
    y = anchor.y + i * STEP_Y;
    if (free(x, y)) break;
  }
  return { x, y };
}
