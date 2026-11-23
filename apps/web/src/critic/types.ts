import type { AiBoardView } from "../domain/critique/aiView";
import type { IssueCandidate } from "../domain/critique/issues";

export type AiProvider = "anthropic" | "openai" | "mock";

export type CriticInput = { system: string; user: string; view: AiBoardView };

/**
 * An environment-specific provider client (design §6: injected into the shared pipeline).
 * `complete` resolves with the raw structured output, which `runCritique` validates, and rejects
 * with a `CriticError` on failure.
 */
export type CriticClient = {
  provider: AiProvider;
  model: string;
  complete(input: CriticInput, signal: AbortSignal): Promise<unknown>;
};

export type CritiqueResult = {
  issues: IssueCandidate[];
  provider: AiProvider | "rules";
  model: string | null;
  durationMs: number;
};

/** The server's env-configured provider, passed to the client as a prop (design §4.5). */
export type CriticServerDefault = { provider: AiProvider; model: string };
