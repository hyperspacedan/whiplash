import "server-only";
import { CriticError } from "./errors";

/** Design §4.5: 1 MiB request cap. */
export const MAX_BODY_BYTES = 1_048_576;

/**
 * Reads the request body as a stream and parses it as JSON. The cap is enforced on the bytes
 * actually read (a `content-length` header is only a fast-path reject, never trusted to allow).
 * Throws `CriticError('payload_too_large')` past `limit`, `CriticError('bad_request')` for a
 * missing body, non-UTF-8 bytes or invalid JSON.
 */
export async function readJsonBody(req: Request, limit = MAX_BODY_BYTES): Promise<unknown> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    req.body?.cancel().catch(() => {});
    throw new CriticError("payload_too_large");
  }
  if (req.body === null) throw new CriticError("bad_request");

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        reader.cancel().catch(() => {});
        throw new CriticError("payload_too_large");
      }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof CriticError) throw e;
    throw new CriticError("bad_request");
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new CriticError("bad_request");
  }
}
