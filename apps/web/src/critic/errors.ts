export const CRITIC_ERROR_CODES = [
  "network",
  "unauthorized",
  "rate_limited",
  "timed_out",
  "model_declined",
  "invalid_response",
  "blocked_url",
  "cors_or_unreachable",
  "bad_request",
  "payload_too_large",
] as const;
export type CriticErrorCode = (typeof CRITIC_ERROR_CODES)[number];

/** Placeholder the UI replaces with `window.location.origin`. */
export const ORIGIN_PLACEHOLDER = "<this site's origin>";

/** Fixed, user-facing copy (design §4.4). A raw upstream error body is never shown. */
export const CRITIC_ERROR_MESSAGES: Record<CriticErrorCode, string> = {
  network: "Couldn't reach the AI provider. Check your connection and try again.",
  unauthorized: "The AI provider rejected the API key. Check it in Settings.",
  rate_limited: "Too many critique requests. Wait a moment and try again.",
  timed_out: "The AI provider took too long to answer. Try again.",
  model_declined: "The model declined to review this board.",
  invalid_response: "The AI provider returned a response Whiplash couldn't use. Try again.",
  blocked_url: "That base URL isn't allowed. Use a public https:// address.",
  cors_or_unreachable: `Couldn't reach the local model. If it's Ollama, start it with OLLAMA_ORIGINS=${ORIGIN_PLACEHOLDER} ollama serve.`,
  bad_request: "The critique request was invalid.",
  payload_too_large: "This board is too large to critique.",
};

export class CriticError extends Error {
  readonly code: CriticErrorCode;
  readonly retryAfterSec?: number;

  constructor(code: CriticErrorCode, retryAfterSec?: number) {
    super(CRITIC_ERROR_MESSAGES[code]);
    this.name = "CriticError";
    this.code = code;
    if (retryAfterSec !== undefined) this.retryAfterSec = retryAfterSec;
  }
}

export function isCriticError(e: unknown): e is CriticError {
  return e instanceof CriticError;
}
