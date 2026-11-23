import { z } from "zod";
import { CritiqueIssueSchema } from "../domain/critique/issues";
import type { Topology } from "../domain/topology";
import { CRITIC_ERROR_CODES, CriticError, toCriticError, type CriticErrorCode } from "./errors";
import { createOpenAiCompatClient, pingOpenAiCompat } from "./openaiCompat";
import { runCritique } from "./runCritique";
import { isLocalBaseUrl, type CriticSettings } from "./settings";
import type { CritiqueResult } from "./types";

/*
 * Design §4.4 / §4.6 "Browser-direct": where a Run critique (or a Test connection) goes.
 * - `rules` never touches the network.
 * - `openai` with a localhost base URL runs the shared pipeline in the browser and never calls
 *   our server; a fetch TypeError there is almost always CORS or a stopped model.
 * - Everything else posts to `/api/critique`, the key only in the `x-critic-key` header.
 */

export type BrowserRunDeps = { fetch: typeof fetch; signal?: AbortSignal };

const PROVIDERS = ["anthropic", "openai", "mock", "rules"] as const;

/** The 200 body of `/api/critique`. Issue candidates are re-validated before they reach the doc. */
const CritiqueResultSchema = z.object({
  issues: z.array(CritiqueIssueSchema.omit({ status: true, createdBy: true, createdAt: true, updatedAt: true })),
  provider: z.enum(PROVIDERS),
  model: z.string().nullable(),
  durationMs: z.number(),
});

const TestResultSchema = z.object({ ok: z.literal(true), provider: z.enum(PROVIDERS), model: z.string().nullable() });

const ErrorBodySchema = z.object({
  error: z.object({ code: z.string(), retryAfterSec: z.number().optional() }),
});

export type TestResult = { provider: CritiqueResult["provider"]; model: string | null };

function isLocal(s: CriticSettings): boolean {
  return s.provider === "openai" && isLocalBaseUrl(s.baseUrl.trim());
}

function localClient(s: CriticSettings, fetch: typeof globalThis.fetch) {
  const model = s.model.trim();
  if (model === "") throw new CriticError("bad_request");
  // No key to a local model: the field is hidden for localhost, so a stored key is a leftover.
  return { baseUrl: s.baseUrl.trim(), model, fetch };
}

/** A network failure on the browser-direct path → the CORS / not-running hint. */
function localError(e: unknown): CriticError {
  const err = toCriticError(e);
  return err.code === "network" ? new CriticError("cors_or_unreachable") : err;
}

/** The request's `settings`: only what the route needs for this provider, never the key. */
function requestSettings(s: CriticSettings): Record<string, string> {
  const model = s.model.trim();
  switch (s.provider) {
    case "anthropic":
      return model ? { provider: "anthropic", model } : { provider: "anthropic" };
    case "openai":
      return { provider: "openai", baseUrl: s.baseUrl.trim(), model };
    default:
      return { provider: "server" };
  }
}

function statusCode(status: number): CriticErrorCode {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 429) return "rate_limited";
  if (status === 413) return "payload_too_large";
  if (status === 504) return "timed_out";
  if (status === 400) return "bad_request";
  return "network";
}

const KNOWN_CODES = new Set<string>(CRITIC_ERROR_CODES);

/** POST to our route. An error body maps to its CriticError code; its message is never used. */
async function post<T>(url: string, body: unknown, s: CriticSettings, deps: BrowserRunDeps, schema: z.ZodType<T>): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  const key = s.apiKey.trim();
  if (key !== "" && s.provider !== "server") headers["x-critic-key"] = key;
  let res: Response;
  try {
    res = await deps.fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
  } catch (e) {
    throw toCriticError(e);
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch (e) {
    if (res.ok) throw toCriticError(e).code === "timed_out" ? new CriticError("timed_out") : new CriticError("invalid_response");
  }
  if (!res.ok) {
    const err = ErrorBodySchema.safeParse(json);
    const code = err.success && KNOWN_CODES.has(err.data.error.code) ? (err.data.error.code as CriticErrorCode) : statusCode(res.status);
    throw new CriticError(code, err.success ? err.data.error.retryAfterSec : undefined);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new CriticError("invalid_response");
  return parsed.data;
}

export async function runFromBrowser(topology: Topology, settings: CriticSettings, deps: BrowserRunDeps): Promise<CritiqueResult> {
  const opts = deps.signal ? { signal: deps.signal } : {};
  if (settings.provider === "rules") return runCritique(topology, null);
  if (isLocal(settings)) {
    try {
      return await runCritique(topology, createOpenAiCompatClient(localClient(settings, deps.fetch)), opts);
    } catch (e) {
      throw localError(e);
    }
  }
  return post("/api/critique", { topology, settings: requestSettings(settings) }, settings, deps, CritiqueResultSchema);
}

/** Test connection for the (unsaved) settings in the dialog. */
export async function testFromBrowser(settings: CriticSettings, deps: BrowserRunDeps): Promise<TestResult> {
  if (settings.provider === "rules") return { provider: "rules", model: null };
  if (isLocal(settings)) {
    const opts = localClient(settings, deps.fetch);
    try {
      await pingOpenAiCompat(opts, deps.signal);
    } catch (e) {
      throw localError(e);
    }
    return { provider: "openai", model: opts.model };
  }
  const r = await post("/api/critique/test", { settings: requestSettings(settings) }, settings, deps, TestResultSchema);
  return { provider: r.provider, model: r.model };
}
