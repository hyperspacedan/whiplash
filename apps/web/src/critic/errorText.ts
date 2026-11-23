import { CRITIC_ERROR_MESSAGES, ORIGIN_PLACEHOLDER, toCriticError } from "./errors";

/**
 * User-facing copy for any critic failure: always the fixed message for its code (design §4.4),
 * with this site's origin filled into the Ollama hint. An upstream message is never shown.
 */
export function criticErrorText(e: unknown, origin: string): string {
  return CRITIC_ERROR_MESSAGES[toCriticError(e).code].replace(ORIGIN_PLACEHOLDER, origin);
}
