import { nanoid } from "nanoid";
import { drawingBytes, MAX_DRAWING_BYTES, MAX_SEED, MAX_SHAPES, type Shape, type StrokeColor } from "@/domain/shapes";

/**
 * Drawing-pad state machine. Pure apart from new shape ids/seeds, so the pad's
 * drawing logic is unit-tested without a DOM. Coordinates are the 0-100 icon box.
 */

export type Tool = "select" | "rect" | "ellipse" | "diamond" | "line" | "arrow" | "text" | "pen";
export type StrokeWidth = "thin" | "bold";
export type Handle = "nw" | "ne" | "sw" | "se";
export type Point = { x: number; y: number };

type Gesture =
  /** `before` is set once a long pen stroke has been split, so the whole stroke stays one undo step. */
  | { kind: "draw"; origin: Point; before?: Shape[] }
  | { kind: "move"; last: Point; before: Shape[] }
  | { kind: "resize"; handle: Handle; before: Shape[] };

export type PadState = {
  shapes: Shape[];
  selectedId: string | null;
  tool: Tool;
  stroke: StrokeColor;
  width: StrokeWidth;
  fill: boolean;
  past: Shape[][];
  future: Shape[][];
  /** True when the last end()/addText was rejected because the pad already holds MAX_SHAPES. */
  limitReached: boolean;
  /** The shape being drawn (not yet in `shapes`). */
  draft: Shape | null;
  gesture: Gesture | null;
};

export type PadAction =
  | { type: "setTool"; tool: Tool }
  | { type: "setStyle"; stroke?: StrokeColor; width?: StrokeWidth; fill?: boolean }
  | { type: "begin"; point: Point }
  | { type: "drag"; point: Point }
  | { type: "end" }
  | { type: "select"; id: string | null }
  | { type: "moveSelected"; dx: number; dy: number }
  | { type: "resizeSelected"; handle: Handle; point: Point }
  | { type: "deleteSelected" }
  | { type: "addText"; point: Point; text: string }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "clear" };

const MAX_HISTORY = 100;
const MAX_PEN_POINTS = 500;
/** Pen points closer than this (box units) to the previous kept point are dropped, to save drawing bytes. */
const MIN_PEN_STEP = 0.75;
const MAX_TEXT = 40;
/** Shapes smaller than this (in box units) on both axes are discarded as accidental clicks. */
const MIN_SIZE = 1;
/** Hit radius around a resize handle, in box units. */
export const HANDLE_RADIUS = 4;
export const TEXT_SIZE: Record<StrokeWidth, number> = { thin: 12, bold: 16 };

export function initialPadState(shapes: Shape[] = []): PadState {
  return {
    shapes,
    selectedId: null,
    tool: "pen",
    stroke: "ink",
    width: "thin",
    fill: false,
    past: [],
    future: [],
    limitReached: false,
    draft: null,
    gesture: null,
  };
}

const clamp = (n: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, n));
const round = (n: number) => Math.round(n * 100) / 100;
const clampPoint = (p: Point): Point => ({ x: round(clamp(p.x)), y: round(clamp(p.y)) });
const newSeed = () => Math.floor(Math.random() * (MAX_SEED + 1));

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

/** Bounds of a shape's stored coordinates (the values the schema keeps inside 0-100). */
function coordBounds(s: Shape): Bounds {
  switch (s.type) {
    case "rect":
    case "ellipse":
    case "diamond":
      return { minX: s.x, minY: s.y, maxX: s.x + s.w, maxY: s.y + s.h };
    case "line":
    case "arrow":
      return {
        minX: Math.min(s.x1, s.x2),
        minY: Math.min(s.y1, s.y2),
        maxX: Math.max(s.x1, s.x2),
        maxY: Math.max(s.y1, s.y2),
      };
    case "text":
      return { minX: s.x, minY: s.y, maxX: s.x, maxY: s.y };
    case "pen": {
      const xs = s.points.map((p) => p[0]);
      const ys = s.points.map((p) => p[1]);
      return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
    }
  }
}

/** Visual bounding box, used for hit-testing and the selection outline. Text width is estimated. */
export function shapeBounds(s: Shape): Bounds {
  if (s.type === "text") {
    return { minX: s.x, minY: s.y - s.size * 0.8, maxX: s.x + s.text.length * s.size * 0.55, maxY: s.y + s.size * 0.2 };
  }
  return coordBounds(s);
}

export function isResizable(s: Shape): boolean {
  return s.type !== "text";
}

/** Topmost shape whose (slightly padded) bounding box contains the point. */
export function hitTest(shapes: Shape[], p: Point): Shape | null {
  const pad = 2;
  for (let i = shapes.length - 1; i >= 0; i--) {
    const b = shapeBounds(shapes[i]);
    if (p.x >= b.minX - pad && p.x <= b.maxX + pad && p.y >= b.minY - pad && p.y <= b.maxY + pad) return shapes[i];
  }
  return null;
}

export function handlePoints(b: Bounds): Record<Handle, Point> {
  return {
    nw: { x: b.minX, y: b.minY },
    ne: { x: b.maxX, y: b.minY },
    sw: { x: b.minX, y: b.maxY },
    se: { x: b.maxX, y: b.maxY },
  };
}

function hitHandle(s: Shape, p: Point): Handle | null {
  if (!isResizable(s)) return null;
  const pts = handlePoints(shapeBounds(s));
  for (const h of ["nw", "ne", "sw", "se"] as const) {
    if (Math.abs(pts[h].x - p.x) <= HANDLE_RADIUS && Math.abs(pts[h].y - p.y) <= HANDLE_RADIUS) return h;
  }
  return null;
}

function translate(s: Shape, dx: number, dy: number): Shape {
  const b = coordBounds(s);
  const cx = round(clamp(dx, -b.minX, 100 - b.maxX));
  const cy = round(clamp(dy, -b.minY, 100 - b.maxY));
  const X = (x: number) => round(x + cx);
  const Y = (y: number) => round(y + cy);
  switch (s.type) {
    case "rect":
    case "ellipse":
    case "diamond":
    case "text":
      return { ...s, x: X(s.x), y: Y(s.y) };
    case "line":
    case "arrow":
      return { ...s, x1: X(s.x1), y1: Y(s.y1), x2: X(s.x2), y2: Y(s.y2) };
    case "pen":
      return { ...s, points: s.points.map(([x, y]) => [X(x), Y(y)] as [number, number]) };
  }
}

/** Resize with the corner opposite `handle` fixed, mapping every coordinate into the new box. */
function resize(s: Shape, handle: Handle, point: Point): Shape {
  if (!isResizable(s)) return s;
  const b = coordBounds(s);
  const p = clampPoint(point);
  const fx = handle === "nw" || handle === "sw" ? b.maxX : b.minX;
  const fy = handle === "nw" || handle === "ne" ? b.maxY : b.minY;
  let minX = Math.min(fx, p.x);
  let maxX = Math.max(fx, p.x);
  let minY = Math.min(fy, p.y);
  let maxY = Math.max(fy, p.y);
  if (maxX - minX < MIN_SIZE) [minX, maxX] = fx >= 100 ? [fx - MIN_SIZE, fx] : [fx, fx + MIN_SIZE];
  if (maxY - minY < MIN_SIZE) [minY, maxY] = fy >= 100 ? [fy - MIN_SIZE, fy] : [fy, fy + MIN_SIZE];
  const ow = b.maxX - b.minX;
  const oh = b.maxY - b.minY;
  const X = (x: number) => round(ow === 0 ? minX + (maxX - minX) / 2 : minX + ((x - b.minX) / ow) * (maxX - minX));
  const Y = (y: number) => round(oh === 0 ? minY + (maxY - minY) / 2 : minY + ((y - b.minY) / oh) * (maxY - minY));
  switch (s.type) {
    case "rect":
    case "ellipse":
    case "diamond":
      return { ...s, x: round(minX), y: round(minY), w: round(maxX - minX), h: round(maxY - minY) };
    case "line":
    case "arrow":
      return { ...s, x1: X(s.x1), y1: Y(s.y1), x2: X(s.x2), y2: Y(s.y2) };
    case "pen":
      return { ...s, points: s.points.map(([x, y]) => [X(x), Y(y)] as [number, number]) };
    case "text":
      return s;
  }
}

function newDraft(state: PadState, p: Point): Shape | null {
  const base = { id: nanoid(), seed: newSeed(), stroke: state.stroke, width: state.width };
  switch (state.tool) {
    case "rect":
    case "ellipse":
    case "diamond":
      return { ...base, type: state.tool, x: p.x, y: p.y, w: 0, h: 0, fill: state.fill };
    case "line":
    case "arrow":
      return { ...base, type: state.tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y };
    case "pen":
      return { ...base, type: "pen", points: [[p.x, p.y]] };
    default:
      return null;
  }
}

function extendDraft(d: Shape, origin: Point, p: Point): Shape {
  switch (d.type) {
    case "rect":
    case "ellipse":
    case "diamond":
      return {
        ...d,
        x: Math.min(origin.x, p.x),
        y: Math.min(origin.y, p.y),
        w: round(Math.abs(p.x - origin.x)),
        h: round(Math.abs(p.y - origin.y)),
      };
    case "line":
    case "arrow":
      return { ...d, x2: p.x, y2: p.y };
    case "pen": {
      // A full stroke (MAX_PEN_POINTS) is split by the "drag" handler before it gets here.
      const last = d.points[d.points.length - 1];
      if (d.points.length >= MAX_PEN_POINTS || Math.hypot(p.x - last[0], p.y - last[1]) < MIN_PEN_STEP) return d;
      return { ...d, points: [...d.points, [p.x, p.y]] };
    }
    default:
      return d;
  }
}

function isDegenerate(d: Shape): boolean {
  switch (d.type) {
    case "rect":
    case "ellipse":
    case "diamond":
      return d.w < MIN_SIZE || d.h < MIN_SIZE;
    case "line":
    case "arrow":
      return Math.hypot(d.x2 - d.x1, d.y2 - d.y1) < MIN_SIZE;
    case "pen":
      return d.points.length < 2;
    default:
      return false;
  }
}

/**
 * A pen draft is full: move it into `shapes` and carry on in a new pen shape
 * that starts where it ended. No history entry yet; "end" commits the whole
 * stroke against the shapes from before it began. At the shape limit the
 * stroke stops growing and flags `limitReached`.
 */
function continuePen(state: PadState, g: Extract<Gesture, { kind: "draw" }>, d: Extract<Shape, { type: "pen" }>, p: Point): PadState {
  const last = d.points[d.points.length - 1];
  if (Math.hypot(p.x - last[0], p.y - last[1]) < MIN_PEN_STEP) return state;
  if (state.shapes.length >= MAX_SHAPES) return state.limitReached ? state : { ...state, limitReached: true };
  const next: Shape = { ...d, id: nanoid(), seed: newSeed(), points: [last, [p.x, p.y]] };
  return { ...state, shapes: [...state.shapes, d], draft: next, gesture: { ...g, before: g.before ?? state.shapes } };
}

/** Commit a new shapes array as one undo step. */
function commit(state: PadState, shapes: Shape[], before: Shape[] = state.shapes): PadState {
  return {
    ...state,
    shapes,
    past: [...state.past, before].slice(-MAX_HISTORY),
    future: [],
    limitReached: false,
  };
}

const mapSelected = (state: PadState, f: (s: Shape) => Shape) =>
  state.shapes.map((s) => (s.id === state.selectedId ? f(s) : s));

function restyle(s: Shape, a: Extract<PadAction, { type: "setStyle" }>): Shape {
  const next: Shape = { ...s, stroke: a.stroke ?? s.stroke, width: a.width ?? s.width };
  if (a.fill !== undefined && (next.type === "rect" || next.type === "ellipse" || next.type === "diamond")) {
    next.fill = a.fill;
  }
  return next;
}

const sameStyle = (a: Shape, b: Shape) =>
  a.stroke === b.stroke && a.width === b.width && ("fill" in a ? a.fill : null) === ("fill" in b ? b.fill : null);

/** Share of the 20 KB budget at which the pad's usage readout turns to a warning. */
const BYTES_WARN_RATIO = 0.9;

/**
 * The pad's usage readout, e.g. "12/200 · 14.2/20 KB". Bytes use the same
 * measure as DrawingSchema and include the shape being drawn, so the budget
 * is visible before Save rejects it.
 */
export function padUsage(state: PadState): { text: string; warn: boolean } {
  const bytes = drawingBytes(state.draft ? [...state.shapes, state.draft] : state.shapes);
  const kb = (n: number) => (n / 1024).toFixed(1).replace(/\.0$/, "");
  const warn = state.limitReached || bytes >= MAX_DRAWING_BYTES * BYTES_WARN_RATIO;
  const shapes = state.limitReached ? `Shape limit reached (${MAX_SHAPES})` : `${state.shapes.length}/${MAX_SHAPES}`;
  return { text: `${shapes} · ${kb(bytes)}/${kb(MAX_DRAWING_BYTES)} KB`, warn };
}

export function padReducer(state: PadState, action: PadAction): PadState {
  switch (action.type) {
    case "setTool":
      return {
        ...state,
        tool: action.tool,
        selectedId: action.tool === "select" ? state.selectedId : null,
        draft: null,
        gesture: null,
      };

    case "setStyle": {
      const next = {
        ...state,
        stroke: action.stroke ?? state.stroke,
        width: action.width ?? state.width,
        fill: action.fill ?? state.fill,
      };
      const sel = state.shapes.find((s) => s.id === state.selectedId);
      if (!sel) return next;
      const restyled = restyle(sel, action);
      if (sameStyle(sel, restyled)) return next;
      return commit(next, state.shapes.map((s) => (s.id === sel.id ? restyled : s)));
    }

    case "begin": {
      const p = clampPoint(action.point);
      if (state.tool === "select") {
        const sel = state.shapes.find((s) => s.id === state.selectedId);
        const handle = sel ? hitHandle(sel, p) : null;
        if (sel && handle) return { ...state, gesture: { kind: "resize", handle, before: state.shapes } };
        const hit = hitTest(state.shapes, p);
        if (!hit) return { ...state, selectedId: null, gesture: null };
        return { ...state, selectedId: hit.id, gesture: { kind: "move", last: p, before: state.shapes } };
      }
      const draft = newDraft(state, p);
      if (!draft) return state;
      return { ...state, draft, selectedId: null, gesture: { kind: "draw", origin: p } };
    }

    case "drag": {
      const g = state.gesture;
      if (!g) return state;
      const p = clampPoint(action.point);
      if (g.kind === "draw") {
        const d = state.draft;
        if (!d) return state;
        if (d.type === "pen" && d.points.length >= MAX_PEN_POINTS) return continuePen(state, g, d, p);
        return { ...state, draft: extendDraft(d, g.origin, p) };
      }
      if (g.kind === "move") {
        return { ...state, shapes: mapSelected(state, (s) => translate(s, p.x - g.last.x, p.y - g.last.y)), gesture: { ...g, last: p } };
      }
      const original = g.before.find((s) => s.id === state.selectedId);
      if (!original) return state;
      return { ...state, shapes: state.shapes.map((s) => (s.id === original.id ? resize(original, g.handle, p) : s)) };
    }

    case "end": {
      const g = state.gesture;
      if (!g) return state;
      const done = { ...state, gesture: null, draft: null };
      if (g.kind === "draw") {
        // A split pen stroke already put its earlier pieces in `shapes`: commit them against `g.before`.
        const settle = (s: PadState) => (g.before ? commit(s, s.shapes, g.before) : s);
        const d = state.draft;
        if (!d || isDegenerate(d)) return settle(done);
        if (state.shapes.length >= MAX_SHAPES) return { ...settle(done), limitReached: true };
        return commit(done, [...state.shapes, d], g.before);
      }
      return done.shapes === g.before ? done : commit(done, done.shapes, g.before);
    }

    case "select":
      return {
        ...state,
        selectedId: action.id !== null && state.shapes.some((s) => s.id === action.id) ? action.id : null,
      };

    case "moveSelected": {
      if (!state.selectedId) return state;
      const shapes = mapSelected(state, (s) => translate(s, action.dx, action.dy));
      return state.gesture ? { ...state, shapes } : commit(state, shapes);
    }

    case "resizeSelected": {
      if (!state.selectedId) return state;
      const shapes = mapSelected(state, (s) => resize(s, action.handle, action.point));
      return state.gesture ? { ...state, shapes } : commit(state, shapes);
    }

    case "deleteSelected": {
      if (!state.selectedId || !state.shapes.some((s) => s.id === state.selectedId)) return state;
      return { ...commit(state, state.shapes.filter((s) => s.id !== state.selectedId)), selectedId: null, gesture: null };
    }

    case "addText": {
      const text = action.text.trim().slice(0, MAX_TEXT);
      if (!text) return state;
      if (state.shapes.length >= MAX_SHAPES) return { ...state, limitReached: true };
      const p = clampPoint(action.point);
      const shape: Shape = {
        id: nanoid(),
        seed: newSeed(),
        stroke: state.stroke,
        width: state.width,
        type: "text",
        x: p.x,
        y: p.y,
        text,
        size: TEXT_SIZE[state.width],
      };
      return commit(state, [...state.shapes, shape]);
    }

    case "undo": {
      if (state.past.length === 0) return state;
      const shapes = state.past[state.past.length - 1];
      return {
        ...state,
        shapes,
        past: state.past.slice(0, -1),
        future: [state.shapes, ...state.future],
        selectedId: shapes.some((s) => s.id === state.selectedId) ? state.selectedId : null,
        limitReached: false,
        draft: null,
        gesture: null,
      };
    }

    case "redo": {
      if (state.future.length === 0) return state;
      const [shapes, ...future] = state.future;
      return {
        ...state,
        shapes,
        past: [...state.past, state.shapes],
        future,
        selectedId: shapes.some((s) => s.id === state.selectedId) ? state.selectedId : null,
        limitReached: false,
        draft: null,
        gesture: null,
      };
    }

    case "clear":
      if (state.shapes.length === 0) return state;
      return { ...commit(state, []), selectedId: null, draft: null, gesture: null };
  }
}
