import { z } from "zod";

/**
 * Presence colours. White name-tag text sits on each (≥ 4.5:1), and each stands
 * off both themes' canvas (≥ 3:1): relative luminance ≈ 0.11–0.18.
 * Verified against globals.css by identity.test.ts.
 */
export const PRESENCE_COLORS = [
  "#dc2626", // red
  "#c2410c", // orange
  "#a16207", // amber
  "#15803d", // green
  "#0f766e", // teal
  "#2563eb", // blue
  "#7c3aed", // violet
  "#db2777", // pink
] as const;

export type PresenceColor = (typeof PRESENCE_COLORS)[number];

export const ADJECTIVES = [
  "Agile", "Bold", "Brave", "Bright", "Calm", "Clever", "Cosmic", "Curious",
  "Daring", "Eager", "Gentle", "Glad", "Happy", "Jolly", "Keen", "Kind",
  "Lively", "Lucky", "Merry", "Nimble", "Quick", "Quiet", "Swift", "Sunny",
  "Witty", "Zesty",
] as const;

export const ANIMALS = [
  "Badger", "Bear", "Beaver", "Bison", "Cheetah", "Crane", "Dolphin", "Falcon",
  "Ferret", "Fox", "Gecko", "Heron", "Ibis", "Koala", "Lemur", "Lynx",
  "Marten", "Moose", "Narwhal", "Otter", "Owl", "Panda", "Puffin", "Raven",
  "Seal", "Tiger", "Walrus", "Yak",
] as const;

export const IDENTITY_KEY = "whiplash:identity";
export const NAME_MAX = 32;

export const PresenceNameSchema = z
  .string()
  .min(1)
  .max(NAME_MAX)
  .refine((s) => s.trim().length > 0, "blank name");
export const PresenceColorSchema = z.enum(PRESENCE_COLORS);
export const IdentitySchema = z.object({ name: PresenceNameSchema, color: PresenceColorSchema });

export type Identity = { name: string; color: PresenceColor };

const pick = <T>(list: readonly T[], rand: () => number): T =>
  list[Math.min(list.length - 1, Math.floor(rand() * list.length))];

export function randomIdentity(rand: () => number = Math.random): Identity {
  return { name: `${pick(ADJECTIVES, rand)} ${pick(ANIMALS, rand)}`, color: pick(PRESENCE_COLORS, rand) };
}

/** The tab's sessionStorage, or null where it is missing or blocked. */
export function sessionStorageOrNull(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function persist(storage: Storage | null, identity: Identity): void {
  try {
    storage?.setItem(IDENTITY_KEY, JSON.stringify(identity));
  } catch {
    // Quota or privacy mode: the identity just doesn't outlive the page.
  }
}

function read(storage: Storage | null): Identity | null {
  try {
    const raw = storage?.getItem(IDENTITY_KEY);
    if (raw == null) return null;
    const parsed = IdentitySchema.safeParse(JSON.parse(raw));
    return parsed.success ? { name: parsed.data.name, color: parsed.data.color } : null;
  } catch {
    return null;
  }
}

/** The stored identity, or a fresh random one (persisted) when none or garbage is stored. */
export function loadIdentity(storage: Storage | null): Identity {
  const stored = read(storage);
  if (stored) return stored;
  const fresh = randomIdentity();
  persist(storage, fresh);
  return fresh;
}

/** Trimmed and clamped to NAME_MAX UTF-16 units without splitting a code point. */
function clampName(name: string): string {
  let out = "";
  for (const ch of name.trim()) {
    if (out.length + ch.length > NAME_MAX) break;
    out += ch;
  }
  return out.trim();
}

/** Renames (keeping the old name when the new one is blank) and persists. */
export function saveName(storage: Storage | null, identity: Identity, name: string): Identity {
  const clamped = clampName(name);
  const next: Identity = { name: clamped || identity.name, color: identity.color };
  persist(storage, next);
  return next;
}
