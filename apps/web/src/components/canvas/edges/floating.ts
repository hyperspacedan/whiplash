import { Position, type XYPosition } from "@xyflow/react";

export type Rect = { x: number; y: number; width: number; height: number };
export type Anchors = {
  sourceX: number;
  sourceY: number;
  sourcePosition: Position;
  targetX: number;
  targetY: number;
  targetPosition: Position;
};

function sidePoint(r: Rect, side: Position): XYPosition {
  switch (side) {
    case Position.Top:
      return { x: r.x + r.width / 2, y: r.y };
    case Position.Bottom:
      return { x: r.x + r.width / 2, y: r.y + r.height };
    case Position.Left:
      return { x: r.x, y: r.y + r.height / 2 };
    case Position.Right:
      return { x: r.x + r.width, y: r.y + r.height / 2 };
  }
}

/**
 * Pick the facing sides of two node rects (the axis with the larger gap wins)
 * so edges leave/enter where the four handles sit, whichever way nodes are laid out.
 */
export function floatingAnchors(s: Rect, t: Rect): Anchors {
  const dx = t.x + t.width / 2 - (s.x + s.width / 2);
  const dy = t.y + t.height / 2 - (s.y + s.height / 2);
  const gapX = Math.abs(dx) - (s.width + t.width) / 2;
  const gapY = Math.abs(dy) - (s.height + t.height) / 2;
  let sp: Position;
  let tp: Position;
  if (gapX > gapY) {
    sp = dx >= 0 ? Position.Right : Position.Left;
    tp = dx >= 0 ? Position.Left : Position.Right;
  } else {
    sp = dy >= 0 ? Position.Bottom : Position.Top;
    tp = dy >= 0 ? Position.Top : Position.Bottom;
  }
  const a = sidePoint(s, sp);
  const b = sidePoint(t, tp);
  return { sourceX: a.x, sourceY: a.y, sourcePosition: sp, targetX: b.x, targetY: b.y, targetPosition: tp };
}
