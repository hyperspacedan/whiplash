import "server-only";
import { z } from "zod";
import { createAnthropicClient, DEFAULT_ANTHROPIC_MODEL, pingAnthropic } from "./anthropic.server";
import { CriticError } from "./errors";
import { createMockClient } from "./mock";
import { createOpenAiCompatClient, pingOpenAiCompat } from "./openaiCompat";
import { assertAllowedBaseUrl, createGuardedFetchOptions } from "./urlGuard.server";
import type { CriticClient, CriticServerDefault } from "./types";

/*
 * Design §4.5 provider resolution for `/api/critique` and `/api/critique/test`. Rules only is a
 * browser-side choice that never calls the server, so it is not a valid request provider.
 */

export const CritiqueSettingsSchema = z.object({
  provider: z.enum(["anthropic", "openai", "server"]),
  baseUrl: z.string().max(500).optional(),
  model: z.string().max(200).optional(),
});
export type CritiqueSettings = z.infer<typeof CritiqueSettingsSchema>;

export const CritiqueRequestSchema = z.object({ topology: z.unknown(), settings: CritiqueSettingsSchema });
export const CritiqueTestRequestSchema = z.object({ settings: CritiqueSettingsSchema });

export type Env = Record<string, string | undefined>;

/** Factories, injectable for tests. */
export type ResolveDeps = {
  createMockClient: typeof createMockClient;
  createAnthropicClient: typeof createAnthropicClient;
  createOpenAiCompatClient: typeof createOpenAiCompatClient;
  pingAnthropic: typeof pingAnthropic;
  pingOpenAiCompat: typeof pingOpenAiCompat;
  createGuardedFetchOptions: typeof createGuardedFetchOptions;
  /** The plain fetch for the trusted env base URL. */
  fetch: typeof fetch;
};

export const defaultDeps: ResolveDeps = {
  createMockClient,
  createAnthropicClient,
  createOpenAiCompatClient,
  pingAnthropic,
  pingOpenAiCompat,
  createGuardedFetchOptions,
  fetch: (input, init) => globalThis.fetch(input, init),
};

/** An env value, with empty or whitespace-only treated as unset. */
function envValue(env: Env, name: string): string | null {
  const v = env[name]?.trim();
  return v ? v : null;
}

function mockDelay(env: Env): number {
  const n = Number(envValue(env, "CRITIC_MOCK_DELAY_MS") ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The server's configured provider, or null when only rules are available (design §4.5). */
export function getServerDefault(env: Env = process.env): CriticServerDefault | null {
  if (envValue(env, "CRITIC_PROVIDER") === "mock") return { provider: "mock", model: "mock" };
  const provider = envValue(env, "CRITIC_DEFAULT_PROVIDER");
  const model = envValue(env, "CRITIC_DEFAULT_MODEL");
  if (provider === "anthropic" && envValue(env, "ANTHROPIC_API_KEY")) {
    return { provider: "anthropic", model: model ?? DEFAULT_ANTHROPIC_MODEL };
  }
  if (provider === "openai" && envValue(env, "OPENAI_API_KEY") && envValue(env, "OPENAI_BASE_URL") && model) {
    return { provider: "openai", model };
  }
  return null;
}

/** What to call, with everything needed to build a client or a ping. Holds the key: never log it. */
type Target =
  | { kind: "rules" }
  | { kind: "mock"; delayMs: number }
  | { kind: "anthropic"; apiKey: string; model?: string; usesServerKey: boolean }
  | { kind: "openai"; baseUrl: string; model: string; apiKey: string; guarded: boolean; usesServerKey: boolean };

function resolveTarget(settings: CritiqueSettings, key: string | null, env: Env): Target {
  // 1. The test override: CI never reaches a real provider.
  if (envValue(env, "CRITIC_PROVIDER") === "mock") return { kind: "mock", delayMs: mockDelay(env) };

  // 2. A user provider with its own key.
  if (key !== null && settings.provider === "anthropic") {
    const model = settings.model?.trim();
    return { kind: "anthropic", apiKey: key, ...(model ? { model } : {}), usesServerKey: false };
  }
  if (key !== null && settings.provider === "openai") {
    const model = settings.model?.trim();
    if (!settings.baseUrl?.trim() || !model) throw new CriticError("bad_request");
    // Every user-supplied base URL is checked up front; IP literals get no connect-time lookup.
    const url = assertAllowedBaseUrl(settings.baseUrl.trim());
    return { kind: "openai", baseUrl: url.href, model, apiKey: key, guarded: true, usesServerKey: false };
  }

  // 3. `server`, or a user provider with no key: the server's trusted env default.
  const def = getServerDefault(env);
  if (def?.provider === "anthropic") {
    return { kind: "anthropic", apiKey: envValue(env, "ANTHROPIC_API_KEY")!, model: def.model, usesServerKey: true };
  }
  if (def?.provider === "openai") {
    return {
      kind: "openai",
      baseUrl: envValue(env, "OPENAI_BASE_URL")!,
      model: def.model,
      apiKey: envValue(env, "OPENAI_API_KEY")!,
      guarded: false,
      usesServerKey: true,
    };
  }

  // 4. Rules only.
  return { kind: "rules" };
}

function openAiOptions(t: Extract<Target, { kind: "openai" }>, deps: ResolveDeps) {
  const base = { baseUrl: t.baseUrl, model: t.model, apiKey: t.apiKey };
  if (!t.guarded) return { ...base, fetch: deps.fetch };
  const { fetch, init } = deps.createGuardedFetchOptions();
  return { ...base, fetch, init };
}

function clientFor(t: Target, deps: ResolveDeps): CriticClient | null {
  switch (t.kind) {
    case "rules":
      return null;
    case "mock":
      return deps.createMockClient({ delayMs: t.delayMs });
    case "anthropic":
      return deps.createAnthropicClient({ apiKey: t.apiKey, ...(t.model !== undefined ? { model: t.model } : {}) });
    case "openai":
      return deps.createOpenAiCompatClient(openAiOptions(t, deps));
  }
}

function usesServerKey(t: Target): boolean {
  return (t.kind === "anthropic" || t.kind === "openai") && t.usesServerKey;
}

/**
 * Design §4.5, in order: `CRITIC_PROVIDER=mock` → a user provider with a key → the server's env
 * default (rate-limited: `usesServerKey`) → rules only (`client: null`). Throws `blocked_url` for
 * a disallowed user base URL and `bad_request` for a user openai choice missing its URL or model.
 */
export function resolveProvider(
  settings: CritiqueSettings,
  key: string | null,
  env: Env = process.env,
  deps: ResolveDeps = defaultDeps,
): { client: CriticClient | null; usesServerKey: boolean } {
  const t = resolveTarget(settings, key, env);
  return { client: clientFor(t, deps), usesServerKey: usesServerKey(t) };
}

export type ProviderCheck = {
  provider: CriticClient["provider"] | "rules";
  model: string | null;
  usesServerKey: boolean;
  /** The minimal upstream call; a no-op for mock and rules. */
  ping(signal: AbortSignal): Promise<void>;
};

/** The same resolution as `resolveProvider`, as a minimal connection check for `/api/critique/test`. */
export function resolveProviderCheck(
  settings: CritiqueSettings,
  key: string | null,
  env: Env = process.env,
  deps: ResolveDeps = defaultDeps,
): ProviderCheck {
  const t = resolveTarget(settings, key, env);
  const noop = async () => {};
  switch (t.kind) {
    case "rules":
      return { provider: "rules", model: null, usesServerKey: false, ping: noop };
    case "mock":
      return { provider: "mock", model: "mock", usesServerKey: false, ping: noop };
    case "anthropic": {
      const model = t.model ?? DEFAULT_ANTHROPIC_MODEL;
      return {
        provider: "anthropic",
        model,
        usesServerKey: t.usesServerKey,
        ping: (signal) => deps.pingAnthropic({ apiKey: t.apiKey, model }, signal),
      };
    }
    case "openai":
      return {
        provider: "openai",
        model: t.model,
        usesServerKey: t.usesServerKey,
        ping: (signal) => deps.pingOpenAiCompat(openAiOptions(t, deps), signal),
      };
  }
}
