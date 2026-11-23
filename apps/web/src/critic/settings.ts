import { z } from "zod";
import type { CriticServerDefault } from "./types";

/*
 * Design §4.8 storage: per-browser critic settings in localStorage (personal preferences, not
 * diagram state). Versioned and validated; anything unreadable falls back to the defaults. The
 * API key lives only here and in the `x-critic-key` request header.
 */

export const CRITIC_SETTINGS_KEY = "whiplash:critic-settings";

export const CRITIC_PROVIDERS = ["rules", "server", "anthropic", "openai"] as const;
export type CriticProviderChoice = (typeof CRITIC_PROVIDERS)[number];

export const CriticSettingsSchema = z.object({
  version: z.literal(1),
  provider: z.enum(CRITIC_PROVIDERS),
  baseUrl: z.string(),
  model: z.string(),
  apiKey: z.string(),
});
export type CriticSettings = z.infer<typeof CriticSettingsSchema>;

/** Base URL presets for OpenAI-compatible providers, each with a suggested model (design §4.6). */
export const PRESETS = {
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4.1-mini" },
  ollama: { label: "Ollama", baseUrl: "http://localhost:11434/v1", model: "llama3.1" },
} as const;
export type PresetId = keyof typeof PRESETS;

export function defaultCriticSettings(serverDefault: CriticServerDefault | null): CriticSettings {
  return { version: 1, provider: serverDefault ? "server" : "rules", baseUrl: "", model: "", apiKey: "" };
}

/** The window's localStorage, or null where it is missing or blocked. */
export function localStorageOrNull(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadCriticSettings(storage: Storage | null, serverDefault: CriticServerDefault | null): CriticSettings {
  const fallback = defaultCriticSettings(serverDefault);
  let raw: string | null = null;
  try {
    raw = storage?.getItem(CRITIC_SETTINGS_KEY) ?? null;
  } catch {
    return fallback;
  }
  if (raw === null) return fallback;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return fallback;
  }
  const parsed = CriticSettingsSchema.safeParse(json);
  if (!parsed.success) return fallback;
  // The server dropped its default since this was saved: rules only, never a silent 'server'.
  if (parsed.data.provider === "server" && !serverDefault) return { ...parsed.data, provider: "rules" };
  return parsed.data;
}

export function saveCriticSettings(storage: Storage | null, s: CriticSettings): void {
  try {
    storage?.setItem(CRITIC_SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Quota or blocked storage: the settings last for this page only.
  }
}

/**
 * What the dialog requires before Save or Test, or null when complete. A user provider needs a
 * key (without one the route would silently fall back to the server default); a localhost model
 * needs none, since the browser calls it directly.
 */
export function validateCriticSettings(s: CriticSettings): string | null {
  const needsKey = s.provider === "anthropic" || (s.provider === "openai" && !isLocalBaseUrl(s.baseUrl.trim()));
  if (s.provider === "openai") {
    const base = s.baseUrl.trim();
    if (base === "") return "Enter a base URL.";
    if (!/^https?:\/\//i.test(base)) return "The base URL must start with http:// or https://.";
    if (s.model.trim() === "") return "Enter a model.";
  }
  if (needsKey && s.apiKey.trim() === "") return "Enter an API key.";
  return null;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Design §4.6 browser-direct: an http(s) URL whose host is localhost, 127.0.0.1 or [::1]. */
export function isLocalBaseUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (u.protocol === "http:" || u.protocol === "https:") && LOCAL_HOSTS.has(u.hostname);
}
