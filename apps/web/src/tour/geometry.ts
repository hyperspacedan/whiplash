import type { TourStep } from "./steps";

export type Rect = { top: number; left: number; width: number; height: number };
export type Placement = { top: number; left: number; side: "right" | "left" | "bottom" | "top" | "center" };

const GAP = 12;
const MARGIN = 12;

/** The part of `r` inside the viewport, or null when none of it is (e.g. clipped off a narrow window). */
function clipToViewport(r: Rect): Rect | null {
  const left = Math.max(0, r.left);
  const top = Math.max(0, r.top);
  const right = Math.min(window.innerWidth, r.left + r.width);
  const bottom = Math.min(window.innerHeight, r.top + r.height);
  if (right <= left || bottom <= top) return null;
  return { top, left, width: right - left, height: bottom - top };
}

function visibleRects(ids: readonly string[], root: ParentNode): Rect[] {
  const out: Rect[] = [];
  for (const id of ids) {
    const el = root.querySelector(`[data-tour="${id}"]`);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    const clipped = clipToViewport({ top: r.top, left: r.left, width: r.width, height: r.height });
    if (clipped) out.push(clipped);
  }
  return out;
}

export function resolveTarget(step: TourStep, root: ParentNode = document): Rect | null {
  if (step.targets.length === 0) return null;
  const rects = visibleRects(step.targets, root);
  if (rects.length === 0) return null;
  if (!step.union) return rects[0];
  const top = Math.min(...rects.map((r) => r.top));
  const left = Math.min(...rects.map((r) => r.left));
  const bottom = Math.max(...rects.map((r) => r.top + r.height));
  const right = Math.max(...rects.map((r) => r.left + r.width));
  return { top, left, width: right - left, height: bottom - top };
}

export function isStepAvailable(step: TourStep, root: ParentNode = document): boolean {
  return step.targets.length === 0 || resolveTarget(step, root) !== null;
}

export function stepFrom(
  from: number,
  dir: 1 | -1,
  available: (i: number) => boolean,
  count: number,
): number | null {
  for (let i = from + dir; i >= 0 && i < count; i += dir) {
    if (available(i)) return i;
  }
  return null;
}

// Near margin wins when the viewport is smaller than the card.
function clamp(v: number, size: number, vp: number): number {
  return Math.max(MARGIN, Math.min(v, vp - MARGIN - size));
}

export function placeCard(
  target: Rect | null,
  card: { width: number; height: number },
  viewport: { width: number; height: number },
): Placement {
  const center: Placement = {
    side: "center",
    left: clamp((viewport.width - card.width) / 2, card.width, viewport.width),
    top: clamp((viewport.height - card.height) / 2, card.height, viewport.height),
  };
  if (!target) return center;

  const right = target.left + target.width;
  const bottom = target.top + target.height;
  const midX = target.left + target.width / 2;
  const midY = target.top + target.height / 2;
  const fitsX = (l: number) => l >= MARGIN && l + card.width <= viewport.width - MARGIN;
  const fitsY = (t: number) => t >= MARGIN && t + card.height <= viewport.height - MARGIN;

  const rl = right + GAP;
  if (fitsX(rl)) {
    return { side: "right", left: rl, top: clamp(midY - card.height / 2, card.height, viewport.height) };
  }
  const ll = target.left - GAP - card.width;
  if (fitsX(ll)) {
    return { side: "left", left: ll, top: clamp(midY - card.height / 2, card.height, viewport.height) };
  }
  const bt = bottom + GAP;
  if (fitsY(bt)) {
    return { side: "bottom", top: bt, left: clamp(midX - card.width / 2, card.width, viewport.width) };
  }
  const tt = target.top - GAP - card.height;
  if (fitsY(tt)) {
    return { side: "top", top: tt, left: clamp(midX - card.width / 2, card.width, viewport.width) };
  }
  return center;
}
