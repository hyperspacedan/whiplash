import type { z } from "zod";
import { AiCritiqueSchema, aiCritiqueJsonSchema, parseAiCritique } from "../domain/critique/aiSchema";
import { CriticError } from "./errors";
import type { CriticClient, CriticInput } from "./types";

/*
 * Design §4.6 "OpenAI-compatible". Isomorphic: no Node imports, so the browser-direct path
 * (localhost models) runs this unchanged with `window.fetch`. Server-side the caller injects
 * undici's `fetch` and `init = { dispatcher, redirect: 'manual' }` from urlGuard.server; any 3xx
 * then maps to `blocked_url`.
 */

export type OpenAiCompatOptions = {
  baseUrl: string;
  model: string;
  apiKey?: string;
  fetch: typeof fetch;
  /** Spread into every request (server: the guarded dispatcher and `redirect: 'manual'`). */
  init?: RequestInit;
};

/** Repair turns after the first answer fails validation (design §4.6). */
const MAX_REPAIRS = 2;
/** How many zod issues a repair message quotes. */
const REPAIR_ISSUES = 3;

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
type ResponseFormat = { type: "json_schema"; json_schema: Record<string, unknown> } | { type: "json_object" };

function endpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

function headers(apiKey: string | undefined, json: boolean): Record<string, string> {
  const h: Record<string, string> = { accept: "application/json" };
  if (json) h["content-type"] = "application/json";
  if (apiKey) h.authorization = `Bearer ${apiKey}`;
  return h;
}

/** The generated schema without its top-level `$schema` key, which strict mode rejects. */
function wireSchema(): Record<string, unknown> {
  const { $schema: _drop, ...rest } = aiCritiqueJsonSchema();
  void _drop;
  return rest;
}

function retryAfter(res: Response): number | undefined {
  const raw = res.headers.get("retry-after");
  if (raw === null) return undefined;
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 0) return Math.max(1, Math.ceil(n));
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return undefined;
  return Math.max(1, Math.ceil((at - Date.now()) / 1000));
}

/** A non-ok status → a fixed-copy CriticError. The upstream body is never read into it. */
function statusError(res: Response): CriticError {
  // The server fetches with `redirect: 'manual'`, so a 3xx arrives here and is never followed.
  if (res.status >= 300 && res.status < 400) return new CriticError("blocked_url");
  if (res.status === 401 || res.status === 403) return new CriticError("unauthorized");
  if (res.status === 429) return new CriticError("rate_limited", retryAfter(res));
  if (res.status === 400 || res.status === 404 || res.status === 422) return new CriticError("bad_request");
  return new CriticError("network");
}

/**
 * A thrown fetch error → CriticError. Only the error's kind is inspected, never its message,
 * so nothing upstream (or the key) leaks. A CriticError in the cause chain (the server's guarded
 * DNS lookup rejecting a private address) is surfaced as itself.
 */
function thrownError(e: unknown): CriticError {
  let cur: unknown = e;
  for (let depth = 0; depth < 5 && typeof cur === "object" && cur !== null; depth++) {
    if (cur instanceof CriticError) return new CriticError(cur.code, cur.retryAfterSec);
    cur = (cur as { cause?: unknown }).cause;
  }
  const name = typeof e === "object" && e !== null && "name" in e ? (e as { name: unknown }).name : "";
  if (name === "AbortError" || name === "TimeoutError") return new CriticError("timed_out");
  // A fetch TypeError (unreachable, CORS, a refused redirect) and anything else.
  return new CriticError("network");
}

async function send(opts: OpenAiCompatOptions, url: string, init: RequestInit): Promise<Response> {
  try {
    return await opts.fetch(url, { ...opts.init, ...init });
  } catch (e) {
    throw thrownError(e);
  }
}

/** Release an unread error body so the connection can be reused (undici holds it otherwise). */
function discard(res: Response): void {
  res.body?.cancel().catch(() => {});
}

function repairMessage(problem: { kind: "json" } | { kind: "schema"; issues: z.ZodError["issues"] }): string {
  if (problem.kind === "json") {
    return "Your previous reply was not valid JSON. Reply again with only the JSON object described in the instructions, with no surrounding text.";
  }
  const lines = problem.issues.slice(0, REPAIR_ISSUES).map((i) => {
    const path = i.path.length > 0 ? i.path.map(String).join(".") : "(root)";
    return `- ${path}: ${i.message}`;
  });
  return [
    "Your previous reply did not match the required JSON schema:",
    ...lines,
    "Reply again with only the corrected JSON object.",
  ].join("\n");
}

type Validation = { ok: true; value: unknown } | { ok: false; repair: string };

function validate(content: string): Validation {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return { ok: false, repair: repairMessage({ kind: "json" }) };
  }
  const parsed = AiCritiqueSchema.safeParse(json);
  if (parsed.success) return { ok: true, value: parsed.data };
  // A bad patch only costs its issue's fix (runCritique's guard drops it): no repair turn for that.
  const lenient = parseAiCritique(json);
  if (lenient !== null) return { ok: true, value: lenient };
  return { ok: false, repair: repairMessage({ kind: "schema", issues: parsed.error.issues }) };
}

/** Upstream response body cap: past it the answer is `invalid_response`, and the rest is never read. */
export const MAX_RESPONSE_BYTES = 2_097_152;

/**
 * Reads the body through a byte counter (web streams only, so it runs in the browser and in Node)
 * and parses it as JSON. Over the cap, the stream is cancelled → `invalid_response`.
 */
async function readJsonCapped(res: Response): Promise<unknown> {
  if (res.body === null) throw new CriticError("invalid_response");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      reader.cancel().catch(() => {});
      throw new CriticError("invalid_response");
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return JSON.parse(text);
}

async function readContent(res: Response): Promise<string> {
  let body: unknown;
  try {
    body = await readJsonCapped(res);
  } catch (e) {
    if (e instanceof CriticError) throw e;
    const name = typeof e === "object" && e !== null && "name" in e ? (e as { name: unknown }).name : "";
    if (name === "AbortError" || name === "TimeoutError") throw new CriticError("timed_out");
    throw new CriticError("invalid_response");
  }
  const content = (body as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices?.[0]?.message
    ?.content;
  if (typeof content !== "string") throw new CriticError("invalid_response");
  return content;
}

export function createOpenAiCompatClient(opts: OpenAiCompatOptions): CriticClient {
  const url = endpoint(opts.baseUrl, "/chat/completions");

  return {
    provider: "openai",
    model: opts.model,
    async complete(input: CriticInput, signal: AbortSignal): Promise<unknown> {
      const messages: ChatMessage[] = [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
      ];
      let format: ResponseFormat = {
        type: "json_schema",
        json_schema: { name: "critique", strict: true, schema: wireSchema() },
      };
      let fellBack = false;
      let repairs = 0;

      for (;;) {
        const res = await send(opts, url, {
          method: "POST",
          headers: headers(opts.apiKey, true),
          body: JSON.stringify({ model: opts.model, messages, response_format: format }),
          signal,
        });
        if (!res.ok) {
          discard(res);
          // A server that rejects json_schema gets one retry in plain JSON mode; the system
          // prompt spells out the shape, and validation still applies.
          if ((res.status === 400 || res.status === 422) && !fellBack) {
            fellBack = true;
            format = { type: "json_object" };
            continue;
          }
          throw statusError(res);
        }
        const content = await readContent(res);
        const v = validate(content);
        if (v.ok) return v.value;
        if (repairs >= MAX_REPAIRS) throw new CriticError("invalid_response");
        repairs++;
        messages.push({ role: "assistant", content }, { role: "user", content: v.repair });
      }
    },
  };
}

/** Minimal reachability and auth check: `GET {baseUrl}/models`. */
export async function pingOpenAiCompat(opts: OpenAiCompatOptions, signal?: AbortSignal): Promise<void> {
  const res = await send(opts, endpoint(opts.baseUrl, "/models"), {
    method: "GET",
    headers: headers(opts.apiKey, false),
    ...(signal ? { signal } : {}),
  });
  discard(res);
  if (!res.ok) throw statusError(res);
}
