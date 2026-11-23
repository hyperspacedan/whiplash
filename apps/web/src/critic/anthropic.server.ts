import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AiCritiqueSchema } from "../domain/critique/aiSchema";
import { CriticError } from "./errors";
import type { CriticClient, CriticInput } from "./types";

/*
 * Design §4.6 "Anthropic" (server only). One client instance per request carries the key; it is
 * never logged or put in an error. SDK errors map through their typed classes, never messages.
 */

import { DEFAULT_ANTHROPIC_MODEL } from "./serverDefault.server";

export { DEFAULT_ANTHROPIC_MODEL };

/** Models that accept the server-side refusal fallback (`fallbacks: 'default'`). */
export const FALLBACK_MODELS: ReadonlySet<string> = new Set([
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-fable-5-1",
  "claude-fable-5-2",
  "claude-sonnet-5-5",
]);
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

const MAX_TOKENS = 16000;
const TIMEOUT_MS = 90_000;

export type AnthropicClientOptions = {
  apiKey: string;
  /** Defaults to `claude-opus-5-5`. */
  model?: string;
  /** Injected in tests; otherwise constructed from `apiKey`. */
  sdk?: Anthropic;
};

/**
 * SDK constructor options. Logging is off so the route's single log line does not depend on
 * `ANTHROPIC_LOG` (the SDK would otherwise log requests and errors itself).
 */
export function anthropicClientOptions(apiKey: string): ConstructorParameters<typeof Anthropic>[0] {
  return { apiKey, timeout: TIMEOUT_MS, maxRetries: 1, logLevel: "off" };
}

function sdkFor(opts: AnthropicClientOptions): Anthropic {
  return opts.sdk ?? new Anthropic(anthropicClientOptions(opts.apiKey));
}

function retryAfter(headers: Headers | undefined): number | undefined {
  const raw = headers?.get("retry-after");
  if (raw == null) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.max(1, Math.ceil(n)) : undefined;
}

/** Most specific class first: the timeout and abort classes extend the connection/API classes. */
function mapError(e: unknown): CriticError {
  if (e instanceof CriticError) return e;
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new CriticError("timed_out");
  if (e instanceof Anthropic.APIUserAbortError) return new CriticError("timed_out");
  if (e instanceof Anthropic.APIConnectionError) return new CriticError("network");
  if (e instanceof Anthropic.AuthenticationError) return new CriticError("unauthorized");
  if (e instanceof Anthropic.PermissionDeniedError) return new CriticError("unauthorized");
  if (e instanceof Anthropic.RateLimitError) return new CriticError("rate_limited", retryAfter(e.headers));
  if (e instanceof Anthropic.BadRequestError) return new CriticError("bad_request");
  if (e instanceof Anthropic.NotFoundError) return new CriticError("bad_request");
  if (e instanceof Anthropic.UnprocessableEntityError) return new CriticError("bad_request");
  if (e instanceof Anthropic.InternalServerError) return new CriticError("network");
  if (e instanceof Anthropic.APIError) return new CriticError("network");
  // Not an HTTP error: the SDK's structured-output parse failure (truncated or off-schema text).
  if (e instanceof Anthropic.AnthropicError) return new CriticError("invalid_response");
  const name = typeof e === "object" && e !== null && "name" in e ? (e as { name: unknown }).name : "";
  if (name === "AbortError" || name === "TimeoutError") return new CriticError("timed_out");
  return new CriticError("network");
}

export function createAnthropicClient(opts: AnthropicClientOptions): CriticClient {
  const model = opts.model || DEFAULT_ANTHROPIC_MODEL;
  const client = sdkFor(opts);

  return {
    provider: "anthropic",
    model,
    async complete(input: CriticInput, signal: AbortSignal): Promise<unknown> {
      let message;
      try {
        // Thinking is omitted (adaptive is the default; Opus 5.5 rejects `disabled`), and no
        // sampling parameters are sent.
        message = await client.beta.messages.parse(
          {
            model,
            max_tokens: MAX_TOKENS,
            system: input.system,
            messages: [{ role: "user", content: input.user }],
            output_config: { format: betaZodOutputFormat(AiCritiqueSchema), effort: "medium" },
            ...(FALLBACK_MODELS.has(model) ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
          },
          { signal },
        );
      } catch (e) {
        throw mapError(e);
      }
      // A refusal means the whole fallback chain declined.
      if (message.stop_reason === "refusal") throw new CriticError("model_declined");
      if (message.stop_reason === "max_tokens") throw new CriticError("invalid_response");
      if (message.parsed_output == null) throw new CriticError("invalid_response");
      return message.parsed_output;
    },
  };
}

/** Minimal auth and model check for `/api/critique/test`. */
export async function pingAnthropic(
  opts: AnthropicClientOptions & { model: string },
  signal?: AbortSignal,
): Promise<void> {
  try {
    await sdkFor(opts).models.retrieve(opts.model, undefined, signal ? { signal } : undefined);
  } catch (e) {
    throw mapError(e);
  }
}
