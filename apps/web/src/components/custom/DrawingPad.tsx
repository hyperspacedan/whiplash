"use client";

import {
  ArrowUpRight,
  Circle,
  Diamond,
  Eraser,
  MousePointer2,
  PaintBucket,
  Pencil,
  Redo2,
  Slash,
  Square,
  Trash2,
  Type,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState, type Dispatch, type KeyboardEvent, type PointerEvent } from "react";
import { MAX_SHAPES, STROKE_COLORS } from "@/domain/shapes";
import { ShapeLayer } from "@/drawing/DrawingSvg";
import { isolateKey } from "./isolateKey";
import {
  handlePoints,
  isResizable,
  shapeBounds,
  TEXT_SIZE,
  type PadAction,
  type PadState,
  type Point,
  type StrokeWidth,
  type Tool,
} from "./padReducer";

const TOOLS: { tool: Tool; label: string; icon: LucideIcon }[] = [
  { tool: "select", label: "Select and move", icon: MousePointer2 },
  { tool: "rect", label: "Rectangle", icon: Square },
  { tool: "ellipse", label: "Ellipse", icon: Circle },
  { tool: "diamond", label: "Diamond", icon: Diamond },
  { tool: "line", label: "Line", icon: Slash },
  { tool: "arrow", label: "Arrow", icon: ArrowUpRight },
  { tool: "text", label: "Text", icon: Type },
  { tool: "pen", label: "Freehand pen", icon: Pencil },
];

const COLOR_LABELS: Record<(typeof STROKE_COLORS)[number], string> = {
  ink: "Ink",
  slate: "Slate",
  red: "Red",
  amber: "Amber",
  green: "Green",
  blue: "Blue",
};

const ICON_BTN =
  "inline-flex size-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent aria-pressed:bg-brand-soft aria-pressed:text-brand";
const TEXT_BTN =
  "inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

/** Text being typed on the pad (UI state). `point` is the text baseline in box units. */
type TextDraft = { point: Point; left: number; top: number; fontPx: number };

/**
 * Excalidraw-style drawing pad over the 0-100 icon box. Drawing state lives in
 * the dialog's `padReducer`; this component maps pointer/keyboard input to actions.
 */
export function DrawingPad({ state, dispatch }: { state: PadState; dispatch: Dispatch<PadAction> }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [text, setText] = useState<TextDraft | null>(null);
  const textSettled = useRef(false);

  const toBox = (e: { clientX: number; clientY: number }): Point => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 };
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    svgRef.current?.focus({ preventScroll: true });
    const point = toBox(e);
    if (state.tool === "text") {
      const r = svgRef.current!.getBoundingClientRect();
      const fontPx = (TEXT_SIZE[state.width] * r.width) / 100;
      textSettled.current = false;
      setText({ point, left: e.clientX - r.left, top: e.clientY - r.top - fontPx * 0.85, fontPx });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dispatch({ type: "begin", point });
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (state.gesture && e.currentTarget.hasPointerCapture(e.pointerId)) dispatch({ type: "drag", point: toBox(e) });
  };
  const onPointerUp = (e: PointerEvent<SVGSVGElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    dispatch({ type: "end" });
  };

  const onPadKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === "z") dispatch({ type: e.shiftKey ? "redo" : "undo" });
    else if (mod && k === "y") dispatch({ type: "redo" });
    else if (e.key === "Delete" || e.key === "Backspace") dispatch({ type: "deleteSelected" });
    else if (e.key.startsWith("Arrow") && state.selectedId) {
      const step = e.shiftKey ? 5 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!d) return;
      dispatch({ type: "moveSelected", dx: d[0], dy: d[1] });
    } else return;
    e.preventDefault();
  };

  const settleText = (value: string | null) => {
    if (textSettled.current || !text) return;
    textSettled.current = true;
    if (value !== null) dispatch({ type: "addText", point: text.point, text: value });
    setText(null);
  };

  const selected = state.shapes.find((s) => s.id === state.selectedId);
  const bounds = selected ? shapeBounds(selected) : null;
  const shapes = state.draft ? [...state.shapes, state.draft] : state.shapes;

  return (
    <div className="flex flex-col gap-2">
      <div role="toolbar" aria-label="Drawing tools" className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="flex items-center gap-0.5">
          {TOOLS.map(({ tool, label, icon: Icon }) => (
            <button
              key={tool}
              type="button"
              data-testid={`pad-tool-${tool}`}
              aria-label={label}
              title={label}
              aria-pressed={state.tool === tool}
              onClick={() => dispatch({ type: "setTool", tool })}
              className={ICON_BTN}
            >
              <Icon size={16} aria-hidden />
            </button>
          ))}
        </div>
        <span className="h-5 w-px bg-border" aria-hidden />
        <div className="flex items-center gap-1" role="group" aria-label="Stroke color">
          {STROKE_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              data-testid={`pad-color-${c}`}
              aria-label={COLOR_LABELS[c]}
              title={COLOR_LABELS[c]}
              aria-pressed={state.stroke === c}
              onClick={() => dispatch({ type: "setStyle", stroke: c })}
              className="grid size-6 place-items-center rounded-full transition-shadow focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand aria-pressed:ring-2 aria-pressed:ring-brand aria-pressed:ring-offset-1 aria-pressed:ring-offset-surface"
            >
              <span className="size-4 rounded-full" style={{ background: `var(--draw-${c})` }} aria-hidden />
            </button>
          ))}
        </div>
        <span className="h-5 w-px bg-border" aria-hidden />
        <div className="flex items-center gap-0.5" role="group" aria-label="Stroke width">
          {(["thin", "bold"] as StrokeWidth[]).map((w) => (
            <button
              key={w}
              type="button"
              data-testid={`pad-width-${w}`}
              aria-label={w === "thin" ? "Thin stroke" : "Bold stroke"}
              title={w === "thin" ? "Thin stroke" : "Bold stroke"}
              aria-pressed={state.width === w}
              onClick={() => dispatch({ type: "setStyle", width: w })}
              className={ICON_BTN}
            >
              <span className="w-4 rounded-full bg-current" style={{ height: w === "thin" ? 1.5 : 3.5 }} aria-hidden />
            </button>
          ))}
          <button
            type="button"
            data-testid="pad-fill"
            aria-label="Fill shapes"
            title="Fill shapes"
            aria-pressed={state.fill}
            onClick={() => dispatch({ type: "setStyle", fill: !state.fill })}
            className={ICON_BTN}
          >
            <PaintBucket size={16} aria-hidden />
          </button>
        </div>
      </div>

      <div className="relative aspect-square w-full max-w-[264px] overflow-hidden rounded-lg border border-border-strong bg-background">
        <svg
          ref={svgRef}
          data-testid="pad-canvas"
          viewBox="0 0 100 100"
          tabIndex={0}
          role="application"
          aria-label="Drawing pad. Delete removes the selected shape, arrow keys move it, Ctrl+Z undoes."
          aria-roledescription="drawing pad"
          className={`block size-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset ${
            state.tool === "select" ? "cursor-default" : state.tool === "text" ? "cursor-text" : "cursor-crosshair"
          }`}
          strokeLinecap="round"
          strokeLinejoin="round"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onPadKeyDown}
        >
          <defs>
            <pattern id="pad-grid" width="10" height="10" patternUnits="userSpaceOnUse">
              <circle cx="5" cy="5" r="0.45" fill="var(--grid-dot)" />
            </pattern>
          </defs>
          <rect width="100" height="100" fill="url(#pad-grid)" />
          <ShapeLayer shapes={shapes} />
          {bounds && selected && (
            <g aria-hidden pointerEvents="none">
              <rect
                x={bounds.minX - 1.5}
                y={bounds.minY - 1.5}
                width={bounds.maxX - bounds.minX + 3}
                height={bounds.maxY - bounds.minY + 3}
                fill="none"
                stroke="var(--brand)"
                strokeWidth={0.6}
                strokeDasharray="2 1.5"
              />
              {isResizable(selected) &&
                Object.entries(handlePoints(bounds)).map(([h, p]) => (
                  <rect
                    key={h}
                    data-testid={`pad-handle-${h}`}
                    x={p.x - 1.6}
                    y={p.y - 1.6}
                    width={3.2}
                    height={3.2}
                    rx={0.6}
                    fill="var(--surface)"
                    stroke="var(--brand)"
                    strokeWidth={0.6}
                  />
                ))}
            </g>
          )}
        </svg>
        {text && (
          <input
            data-testid="pad-text-input"
            aria-label="Text"
            autoFocus
            maxLength={40}
            className="absolute min-w-16 rounded-sm border border-brand bg-surface px-0.5 leading-none text-foreground outline-none"
            style={{ left: text.left, top: text.top, fontSize: text.fontPx, color: `var(--draw-${state.stroke})` }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                settleText(e.currentTarget.value);
              } else if (e.key === "Escape") {
                // Cancels the text only: the dialog stays open.
                e.preventDefault();
                isolateKey(e);
                settleText(null);
              }
            }}
            onBlur={(e) => settleText(e.currentTarget.value)}
          />
        )}
      </div>

      <div className="flex items-center gap-1">
        <button type="button" data-testid="pad-undo" className={TEXT_BTN} disabled={state.past.length === 0} onClick={() => dispatch({ type: "undo" })}>
          <Undo2 size={14} aria-hidden /> Undo
        </button>
        <button type="button" data-testid="pad-redo" className={TEXT_BTN} disabled={state.future.length === 0} onClick={() => dispatch({ type: "redo" })}>
          <Redo2 size={14} aria-hidden /> Redo
        </button>
        <button type="button" data-testid="pad-clear" className={TEXT_BTN} disabled={state.shapes.length === 0} onClick={() => dispatch({ type: "clear" })}>
          <Eraser size={14} aria-hidden /> Clear
        </button>
        <button type="button" data-testid="pad-delete" className={TEXT_BTN} disabled={!selected} onClick={() => dispatch({ type: "deleteSelected" })}>
          <Trash2 size={14} aria-hidden /> Delete
        </button>
        <span role="status" className={`ml-auto font-mono text-[11px] ${state.limitReached ? "text-danger" : "text-muted"}`}>
          {state.limitReached ? `Shape limit reached (${MAX_SHAPES})` : `${state.shapes.length}/${MAX_SHAPES}`}
        </span>
      </div>
    </div>
  );
}
