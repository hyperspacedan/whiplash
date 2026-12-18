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

/** A coordinate for path data: at most two decimals, no trailing zeros. */
const n = (v: number) => String(Math.round(v * 100) / 100);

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

export function renderShapes(
  shapes: Shape[],
  palette: Record<StrokeColor, string>,
): { paths: PathSpec[]; texts: TextSpec[] } {
  const paths: PathSpec[] = [];
  const texts: TextSpec[] = [];

  for (const s of shapes) {
    const color = palette[s.stroke];
    const strokeWidth = STROKE_WIDTH[s.width];
    const outline = (d: string, filled = false): PathSpec => ({ d, stroke: color, fill: filled ? color : null, strokeWidth });
    const segment = (x1: number, y1: number, x2: number, y2: number) => `M${n(x1)},${n(y1)}L${n(x2)},${n(y2)}`;

    switch (s.type) {
      case "rect":
        paths.push(outline(`M${n(s.x)},${n(s.y)}H${n(s.x + s.w)}V${n(s.y + s.h)}H${n(s.x)}Z`, s.fill));
        break;
      case "ellipse": {
        const rx = s.w / 2, ry = s.h / 2, cy = s.y + ry;
        const arc = `A${n(rx)},${n(ry)} 0 1 0`;
        paths.push(outline(`M${n(s.x)},${n(cy)}${arc} ${n(s.x + s.w)},${n(cy)}${arc} ${n(s.x)},${n(cy)}Z`, s.fill));
        break;
      }
      case "diamond": {
        const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
        paths.push(outline(`M${n(cx)},${n(s.y)}L${n(s.x + s.w)},${n(cy)}L${n(cx)},${n(s.y + s.h)}L${n(s.x)},${n(cy)}Z`, s.fill));
        break;
      }
      case "line":
        paths.push(outline(segment(s.x1, s.y1, s.x2, s.y2)));
        break;
      case "arrow": {
        paths.push(outline(segment(s.x1, s.y1, s.x2, s.y2)));
        const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        const [a, b] = [1, -1].map((sign) => {
          const t = angle + Math.PI + sign * ARROW_HEAD_ANGLE;
          return [s.x2 + ARROW_HEAD_LENGTH * Math.cos(t), s.y2 + ARROW_HEAD_LENGTH * Math.sin(t)];
        });
        paths.push(outline(`M${n(a[0])},${n(a[1])}L${n(s.x2)},${n(s.y2)}L${n(b[0])},${n(b[1])}`));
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
