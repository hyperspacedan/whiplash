import { useMemo } from "react";
import { STROKE_COLORS, type Shape, type StrokeColor } from "@/domain/shapes";
import { renderShapes } from "./render";

const PALETTE = Object.fromEntries(STROKE_COLORS.map((c) => [c, `var(--draw-${c})`])) as Record<StrokeColor, string>;

/** The rendered shapes as SVG children (no wrapper), for any 0-100 viewBox. Text is rendered as text nodes, never markup. */
export function ShapeLayer({ shapes }: { shapes: Shape[] }) {
  const { paths, texts } = useMemo(() => renderShapes(shapes, PALETTE), [shapes]);
  return (
    <>
      {paths.map((p, i) => (
        <path key={i} d={p.d} fill={p.fill ?? "none"} stroke={p.stroke ?? "none"} strokeWidth={p.strokeWidth} />
      ))}
      {texts.map((t, i) => (
        <text key={i} x={t.x} y={t.y} fontSize={t.size} fill={t.fill} fontFamily="var(--font-sans)">
          {t.text}
        </text>
      ))}
    </>
  );
}

export function DrawingSvg({ shapes, size, title }: { shapes: Shape[]; size: number; title?: string }) {
  const glyph = (title?.trim()[0] ?? "?").toUpperCase();

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      role="img"
      aria-label={title}
      data-testid="drawing-svg"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shapes.length === 0 ? (
        <>
          <rect x="8" y="8" width="84" height="84" rx="18" fill="none" stroke="var(--draw-slate)" strokeWidth="3" />
          <text
            x="50"
            y="50"
            textAnchor="middle"
            dominantBaseline="central"
            fontSize="48"
            fontWeight="600"
            fill="var(--draw-ink)"
            fontFamily="var(--font-sans)"
          >
            {glyph}
          </text>
        </>
      ) : (
        <ShapeLayer shapes={shapes} />
      )}
    </svg>
  );
}
