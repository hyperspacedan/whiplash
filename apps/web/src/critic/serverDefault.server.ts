import "server-only";
import type { CriticServerDefault } from "./types";

/*
 * Design §4.5: the server's env-configured default provider. Kept free of provider SDKs and
 * undici, because the page imports it to pass `criticServerDefault` to the client.
 */

export type Env = Record<string, string | undefined>;

export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";

/** An env value, with empty or whitespace-only treated as unset. */
export function envValue(env: Env, name: string): string | null {
  const v = env[name]?.trim();
  return v ? v : null;
}

/** The server's configured provider, or null when only rules are available. */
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
