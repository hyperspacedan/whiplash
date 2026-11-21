import { z } from "zod";
import { ELEMENT_ID } from "./ids";
import { ROLES } from "./roles";
import { DrawingSchema } from "./shapes";

export const ComponentDefSchema = z.object({
  id: ELEMENT_ID,
  name: z.string().trim().min(1).max(60),
  description: z.string().max(500).default(""),
  actsLike: z.enum(ROLES).default("other"),
  drawing: DrawingSchema,
});
export type ComponentDef = z.infer<typeof ComponentDefSchema>;

export const CUSTOM_PREFIX = "custom:";
export const CUSTOM_DELETED_KIND = "customDeleted";

export function customKind(defId: string): string {
  return `${CUSTOM_PREFIX}${defId}`;
}

export function parseCustomKind(kind: string): string | null {
  return kind.startsWith(CUSTOM_PREFIX) ? kind.slice(CUSTOM_PREFIX.length) : null;
}
