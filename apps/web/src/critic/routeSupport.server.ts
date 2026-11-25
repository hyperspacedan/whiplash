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
/** Requests on a user's own key: 60 per 10 min per IP, shared by `/api/critique` and `/test`. */
const userKeyLimiter = createRateLimiter({ limit: 60, windowMs: 600_000 });

/**
 * Cross-site guard: a request carrying an `Origin` that differs from the public origin
 * (`x-forwarded-proto`/`x-forwarded-host` when a proxy sets them, else the request URL and
 * `host`) gets a 403 `bad_request`, with the body cancelled unread. No `Origin` passes (non-browser
 * callers, same-origin GET-less fetches); it is a CSRF/cross-site guard, not authentication.
 */
export function rejectForeignOrigin(req: Request): Response | null {
  const origin = req.headers.get("origin");
  if (origin === null) return null;
  const url = new URL(req.url);
  const first = (v: string | null) => v?.split(",")[0]?.trim() || null;
  const proto = first(req.headers.get("x-forwarded-proto")) ?? url.protocol.replace(/:$/, "");
  const host = first(req.headers.get("x-forwarded-host")) ?? first(req.headers.get("host")) ?? url.host;
  if (origin === `${proto}://${host}`) return null;
  req.body?.cancel().catch(() => {});
  return errorResponse(new CriticError("bad_request"), undefined, 403);
}

/**
 * The client IP for rate limiting, from a header the platform sets and the client cannot:
 * the one named by `TRUSTED_IP_HEADER`, else `x-real-ip` on Vercel (`VERCEL=1`), else `'local'`.
 * `x-forwarded-for` is never read: its leftmost hop is client-controlled.
 */
export function clientIp(req: Request, env: Record<string, string | undefined> = process.env): string {
  const trusted = env.TRUSTED_IP_HEADER?.trim();
  const name = trusted ? trusted : env.VERCEL === "1" ? "x-real-ip" : null;
  const value = name ? req.headers.get(name)?.trim() : null;
  return value ? value : "local";
}

/** Throws `CriticError('rate_limited', retryAfterSec)` when this IP has used up its window. */
export function takeServerKeyToken(req: Request): void {
  const r = serverKeyLimiter.take(clientIp(req));
  if (!r.ok) throw new CriticError("rate_limited", r.retryAfterSec);
}

/** The same for a request on the user's own key (a looser limit). */
export function takeUserKeyToken(req: Request): void {
  const r = userKeyLimiter.take(clientIp(req));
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
