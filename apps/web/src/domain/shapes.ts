import { z } from "zod";
import { ELEMENT_ID } from "./ids";

export const STROKE_COLORS = ["ink", "slate", "red", "amber", "green", "blue"] as const;
export type StrokeColor = (typeof STROKE_COLORS)[number];

export const MAX_SHAPES = 200;
export const MAX_DRAWING_BYTES = 20480;

const coord = z.number().min(0).max(100);

const base = {
  id: ELEMENT_ID,
  seed: z.number().int().min(0),
  stroke: z.enum(STROKE_COLORS),
  width: z.enum(["thin", "bold"]),
};

const box = { x: coord, y: coord, w: coord.positive(), h: coord.positive(), fill: z.boolean() };
const segment = { x1: coord, y1: coord, x2: coord, y2: coord };

export const ShapeSchema = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("rect"), ...box }),
  z.object({ ...base, type: z.literal("ellipse"), ...box }),
  z.object({ ...base, type: z.literal("diamond"), ...box }),
  z.object({ ...base, type: z.literal("line"), ...segment }),
  z.object({ ...base, type: z.literal("arrow"), ...segment }),
  z.object({ ...base, type: z.literal("text"), x: coord, y: coord, text: z.string().min(1).max(40), size: z.number().min(8).max(40) }),
  z.object({ ...base, type: z.literal("pen"), points: z.array(z.tuple([coord, coord])).min(2).max(500) }),
]);
export type Shape = z.infer<typeof ShapeSchema>;

export const DrawingSchema = z
  .array(ShapeSchema)
  .max(MAX_SHAPES)
  .refine((d) => new TextEncoder().encode(JSON.stringify(d)).length <= MAX_DRAWING_BYTES, {
    message: "drawing is too large (max 20 KB)",
  });
export type Drawing = z.infer<typeof DrawingSchema>;
