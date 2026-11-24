/** Replace every occurrence of each secret in `text` with `***`. */
export function redactSecrets(
  text: string,
  secrets: (string | undefined)[],
): string {
  const all = new Set<string>();
  for (const secret of secrets) {
    if (!secret) continue;
    all.add(secret);
    try {
      const u = new URL(secret);
      if (u.password) {
        all.add(u.password);
        all.add(decodeURIComponent(u.password));
      }
      if (u.username && u.password) {
        all.add(`${u.username}:${u.password}@`);
        all.add(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}@`);
      }
    } catch {
      // not a URL: redact it as a plain string
    }
  }
  let out = text;
  // Longest first, so a url is replaced whole before its parts.
  for (const s of [...all].sort((a, b) => b.length - a.length)) {
    out = out.split(s).join("***");
  }
  return out;
}

/**
 * A new Error whose message has every secret redacted. The original is not
 * attached as `cause`, so nothing that logs the result can reach it.
 */
export function redactError(
  err: unknown,
  secrets: (string | undefined)[],
): Error {
  const message = err instanceof Error ? err.message : String(err);
  return new Error(redactSecrets(message, secrets));
}
