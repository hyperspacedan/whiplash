/** How deep a chain of causes is followed. */
const MAX_DEPTH = 5;

/**
 * A one-line reason for a database error that reaches past wrappers such as
 * drizzle's "Failed query": each `cause`, each `AggregateError` member, and
 * any `code` (e.g. ECONNREFUSED) are included. Not redacted.
 *
 * `causeFirst` puts each cause before its wrapper, so a line cut short keeps
 * the root cause rather than the wrapper's SQL text.
 */
export function describeDbError(
  err: unknown,
  { causeFirst = false }: { causeFirst?: boolean } = {},
): string {
  return describe(err, 0, causeFirst) || "unknown error";
}

function describe(err: unknown, depth: number, causeFirst: boolean): string {
  if (err === undefined || err === null) return "";
  if (!(err instanceof Error)) return String(err);
  const code = (err as { code?: unknown }).code;
  let head = err.message;
  if (typeof code === "string" && code && !head.includes(code)) {
    head = head ? `${head} [${code}]` : code;
  }
  const parts = head ? [head] : [];
  if (depth < MAX_DEPTH) {
    if (err instanceof AggregateError) {
      const members = err.errors
        .map((e: unknown) => describe(e, depth + 1, causeFirst))
        .filter(Boolean);
      if (members.length > 0) parts.push(members.join("; "));
    }
    const cause = describe(err.cause, depth + 1, causeFirst);
    if (cause) parts.push(cause);
  }
  if (causeFirst) parts.reverse();
  return parts.join(": ");
}
