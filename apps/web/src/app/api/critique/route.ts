import { parseTopology } from "../../../domain/topology";
import { CriticError } from "../../../critic/errors";
import { readJsonBody } from "../../../critic/readBody.server";
import { CritiqueRequestSchema, resolveProvider } from "../../../critic/resolveProvider.server";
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
} from "../../../critic/routeSupport.server";
import { runCritique } from "../../../critic/runCritique";

// Design §4.5: Node runtime (the guarded undici Agent, the Anthropic SDK), never cached.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `POST /api/critique`: `{ topology, settings }` + optional `x-critic-key` → `CritiqueResult`. */
export async function POST(req: Request): Promise<Response> {
  const start = performance.now();
  let provider: string | null = null;
  let model: string | null = null;
  const done = (code: LogCode) => logRequest("critique", { provider, model, ms: performance.now() - start, code });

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
    const parsed = CritiqueRequestSchema.safeParse(await readJsonBody(req));
    if (!parsed.success) throw new CriticError("bad_request");
    const topo = parseTopology(parsed.data.topology);
    if (!topo.ok) {
      done("bad_request");
      return errorResponse(new CriticError("bad_request"), topo.error);
    }

    const { client, usesServerKey } = resolveProvider(parsed.data.settings, readUserKey(req), process.env);
    provider = client?.provider ?? "rules";
    model = client?.model ?? null;
    if (usesServerKey) takeServerKeyToken(req);
    else if (readUserKey(req)) takeUserKeyToken(req);

    // A client disconnect also cancels the upstream call.
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]);
    const result = await runCritique(topo.topology, client, { signal });
    done("ok");
    return jsonResponse(result);
  } catch (e) {
    const err = routeError(e, req);
    done(err.code);
    return errorResponse(err);
  }
}
