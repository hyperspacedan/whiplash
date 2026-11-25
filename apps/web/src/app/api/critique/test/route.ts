import { CriticError } from "../../../../critic/errors";
import { readJsonBody } from "../../../../critic/readBody.server";
import { CritiqueTestRequestSchema, resolveProviderCheck } from "../../../../critic/resolveProvider.server";
import {
  errorResponse,
  jsonResponse,
  rejectForeignOrigin,
  rejectNonJson,
  logRequest,
  readUserKey,
  takeServerKeyToken,
  takeUserKeyToken,
  routeError,
  UPSTREAM_TIMEOUT_MS,
  type LogCode,
} from "../../../../critic/routeSupport.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `POST /api/critique/test`: the same resolution as `/api/critique`, then a minimal call
 * (Anthropic `models.retrieve`, OpenAI-compatible `GET {base}/models`; mock and rules are ok at
 * once) → `{ ok: true, provider, model }` or `{ error }`.
 */
export async function POST(req: Request): Promise<Response> {
  const start = performance.now();
  let provider: string | null = null;
  let model: string | null = null;
  const done = (code: LogCode) => logRequest("critique-test", { provider, model, ms: performance.now() - start, code });

  const foreign = rejectForeignOrigin(req);
  if (foreign) {
    done("bad_request");
    return foreign;
  }

  const notJson = rejectNonJson(req);
  if (notJson) {
    done("bad_request");
    return notJson;
  }

  try {
    const parsed = CritiqueTestRequestSchema.safeParse(await readJsonBody(req));
    if (!parsed.success) throw new CriticError("bad_request");
    const check = resolveProviderCheck(parsed.data.settings, readUserKey(req), process.env);
    provider = check.provider;
    model = check.model;
    if (check.usesServerKey) takeServerKeyToken(req);
    else if (readUserKey(req)) takeUserKeyToken(req);
    await check.ping(AbortSignal.any([req.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]));
    done("ok");
    return jsonResponse({ ok: true, provider: check.provider, model: check.model });
  } catch (e) {
    const err = routeError(e, req);
    done(err.code);
    return errorResponse(err);
  }
}
