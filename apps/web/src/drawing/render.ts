import rough from "roughjs";
import type { Drawable } from "roughjs/bin/core";
import { getStroke } from "perfect-freehand";
import type { Shape, StrokeColor } from "@/domain/shapes";

export type PathSpec = { d: string; stroke: string | null; fill: string | null; strokeWidth: number };
export type TextSpec = { x: number; y: number; text: string; size: number; fill: string };

// Stroke widths in viewBox units (the drawing box is 0-100).
const STROKE_WIDTH = { thin: 1.5, bold: 3 } as const;
// perfect-freehand outlines are filled, so `size` is the full stroke thickness.
const PEN_SIZE = { thin: 2.5, bold: 5 } as const;
const ARROW_HEAD_LENGTH = 9;
const ARROW_HEAD_ANGLE = Math.PI / 7;

const generator = rough.generator();

/**
 * Standard quadratic-midpoint outline helper from the perfect-freehand README.
 */
function getSvgPathFromStroke(points: number[][]): string {
  const len = points.length;
  if (len < 4) return "";
  const avg = (a: number, b: number) => (a + b) / 2;
  let a = points[0];
  let b = points[1];
  const c = points[2];
  let result = `M${a[0].toFixed(2)},${a[1].toFixed(2)} Q${b[0].toFixed(2)},${b[1].toFixed(2)} ${avg(b[0], c[0]).toFixed(2)},${avg(b[1], c[1]).toFixed(2)} T`;
  for (let i = 2, max = len - 1; i < max; i++) {
    a = points[i];
    b = points[i + 1];
    result += `${avg(a[0], b[0]).toFixed(2)},${avg(a[1], b[1]).toFixed(2)} `;
  }
  return result + "Z";
}

function fromDrawable(drawable: Drawable): PathSpec[] {
  return generator.toPaths(drawable).map((p) => ({
    d: p.d,
    stroke: p.stroke && p.stroke !== "none" ? p.stroke : null,
    fill: p.fill && p.fill !== "none" ? p.fill : null,
    strokeWidth: p.strokeWidth,
  }));
}

export function renderShapes(
  shapes: Shape[],
  palette: Record<StrokeColor, string>,
): { paths: PathSpec[]; texts: TextSpec[] } {
  const paths: PathSpec[] = [];
  const texts: TextSpec[] = [];

  for (const s of shapes) {
    const color = palette[s.stroke];
    const strokeWidth = STROKE_WIDTH[s.width];
    const opts = { seed: s.seed + 1, roughness: 1.2, bowing: 1, strokeWidth, stroke: color };
    const line = (x1: number, y1: number, x2: number, y2: number) =>
      fromDrawable(generator.line(x1, y1, x2, y2, opts));

    switch (s.type) {
      case "rect":
      case "ellipse":
      case "diamond": {
        const o = s.fill ? { ...opts, fill: color, fillStyle: "solid" } : opts;
        const drawable =
          s.type === "rect"
            ? generator.rectangle(s.x, s.y, s.w, s.h, o)
            : s.type === "ellipse"
              ? generator.ellipse(s.x + s.w / 2, s.y + s.h / 2, s.w, s.h, o)
              : generator.polygon(
                  [
                    [s.x + s.w / 2, s.y],
                    [s.x + s.w, s.y + s.h / 2],
                    [s.x + s.w / 2, s.y + s.h],
                    [s.x, s.y + s.h / 2],
                  ],
                  o,
                );
        paths.push(...fromDrawable(drawable));
        break;
      }
      case "line":
        paths.push(...line(s.x1, s.y1, s.x2, s.y2));
        break;
      case "arrow": {
        paths.push(...line(s.x1, s.y1, s.x2, s.y2));
        const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        for (const sign of [1, -1]) {
          const a = angle + Math.PI + sign * ARROW_HEAD_ANGLE;
          paths.push(
            ...line(s.x2, s.y2, s.x2 + ARROW_HEAD_LENGTH * Math.cos(a), s.y2 + ARROW_HEAD_LENGTH * Math.sin(a)),
          );
        }
        break;
      }
      case "text":
        texts.push({ x: s.x, y: s.y, text: s.text, size: s.size, fill: color });
        break;
      case "pen": {
        const outline = getStroke(s.points, {
          size: PEN_SIZE[s.width],
          thinning: 0.6,
          smoothing: 0.5,
          streamline: 0.5,
        });
        const d = getSvgPathFromStroke(outline);
        if (d) paths.push({ d, stroke: null, fill: color, strokeWidth: 0 });
        break;
      }
    }
  }
  return { paths, texts };
}
