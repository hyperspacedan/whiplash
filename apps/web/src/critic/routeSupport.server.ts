import "server-only";
import { CRITIC_ERROR_MESSAGES, CriticError, toCriticError, type CriticErrorCode } from "./errors";
import { createRateLimiter } from "./rateLimit.server";

/*
 * Shared plumbing for `/api/critique` and `/api/critique/test` (design §4.5): error → status
 * mapping, the per-IP limiter on the server's key, client IP, key header and the one log line.
 * Nothing here reads, logs or returns an upstream error message or the key.
 */

export const UPSTREAM_TIMEOUT_MS = 90_000;

const STATUS: Record<CriticErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  blocked_url: 400,
  payload_too_large: 413,
  rate_limited: 429,
  timed_out: 504,
  model_declined: 422,
  invalid_response: 502,
  network: 502,
  // Browser-only in practice; mapped for completeness.
  cors_or_unreachable: 502,
};

/**
 * The routes' catch mapping. A client disconnect aborts the request signal, which the upstream
 * call sees as an abort; report that as `network`, so `timed_out` in the logs always means the
 * 90 s upstream timeout.
 */
export function routeError(e: unknown, req: Request): CriticError {
  const err = toCriticError(e);
  // The pipeline and the clients already map an abort to `timed_out`, so check the mapped code.
  if (err.code === "timed_out" && req.signal.aborted) return new CriticError("network");
  return err;
}

const NO_STORE = { "cache-control": "no-store" };

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

/**
 * `{ error: { code, message } }` with the mapped status. `message` is the fixed copy, or an
 * explicit override (the parseTopology message, which describes only the request's own shape).
 */
export function errorResponse(err: CriticError, message?: string, status = STATUS[err.code]): Response {
  const headers: Record<string, string> = {};
  const error: { code: CriticErrorCode; message: string; retryAfterSec?: number } = {
    code: err.code,
    message: message ?? CRITIC_ERROR_MESSAGES[err.code],
  };
  if (err.code === "rate_limited" && err.retryAfterSec !== undefined) {
    error.retryAfterSec = err.retryAfterSec;
    headers["retry-after"] = String(err.retryAfterSec);
  }
  return jsonResponse({ error }, status, headers);
}

/**
 * Both routes take JSON only: a `content-type` not starting with `application/json` gets a 415
 * with code `bad_request` (no new error code: the client copy is the same), before the body is
 * read. Returns null for a JSON request.
 */
export function rejectNonJson(req: Request): Response | null {
  const type = (req.headers.get("content-type") ?? "").trim().toLowerCase();
  if (type.startsWith("application/json")) return null;
  req.body?.cancel().catch(() => {});
  return errorResponse(new CriticError("bad_request"), undefined, 415);
}

/** One process-wide limiter for requests on the server's own key: 10 per 10 min per IP. */
const serverKeyLimiter = createRateLimiter({ limit: 10, windowMs: 600_000 });

/**
 * The first `x-forwarded-for` hop, else `'local'`. Spoofable unless a trusted proxy overwrites
 * the header; acceptable for a single-process demo limiter (see DECISIONS).
 */
export function clientIp(req: Request): string {
  const first = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return first ? first : "local";
}

/** Throws `CriticError('rate_limited', retryAfterSec)` when this IP has used up its window. */
export function takeServerKeyToken(req: Request): void {
  const r = serverKeyLimiter.take(clientIp(req));
  if (!r.ok) throw new CriticError("rate_limited", r.retryAfterSec);
}

/** The user's key from `x-critic-key`, or null when absent or blank. */
export function readUserKey(req: Request): string | null {
  const k = req.headers.get("x-critic-key")?.trim();
  return k ? k : null;
}

/** The model is user-supplied: restrict it to a safe charset so it cannot forge log lines. */
function logToken(v: string | null | undefined): string {
  if (!v) return "-";
  return v.slice(0, 100).replace(/[^A-Za-z0-9._:/@+-]/g, "_");
}

export type LogCode = CriticErrorCode | "ok";

/** The single log line per request. Never the body, headers, key or an error message. */
export function logRequest(
  route: "critique" | "critique-test",
  f: { provider: string | null; model: string | null; ms: number; code: LogCode },
): void {
  console.info(`${route} provider=${logToken(f.provider)} model=${logToken(f.model)} ms=${Math.round(f.ms)} code=${f.code}`);
}
