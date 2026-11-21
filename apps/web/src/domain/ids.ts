import { z } from "zod";

/** Board element ids: nanoid-compatible, bounded. */
export const ELEMENT_ID = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "id must be 1-64 characters of A-Z, a-z, 0-9, _ or -");

export const NOTE_KIND = "note";
export const GROUP_KIND = "group";
