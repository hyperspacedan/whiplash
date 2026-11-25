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
      // Not a URL: redact it as a plain string, plus the user and password
      // of a key=value DSN.
      for (const value of dsnCredentials(secret)) all.add(value);
    }
  }
  let out = text;
  // Longest first, so a url is replaced whole before its parts.
  for (const s of [...all].sort((a, b) => b.length - a.length)) {
    out = out.split(s).join("***");
  }
  return out;
}

/** The values of `user=` and `password=` in a key=value DSN, quoted and unquoted. */
function dsnCredentials(dsn: string): string[] {
  const values: string[] = [];
  const pattern = /(?:^|\s)(?:user|password)\s*=\s*('(?:[^'\\]|\\.)*'|\S+)/g;
  for (const [, raw] of dsn.matchAll(pattern)) {
    values.push(raw);
    if (raw.startsWith("'")) {
      const inner = raw.slice(1, -1).replace(/\\(.)/g, "$1");
      if (inner) values.push(inner);
    }
  }
  return values;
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
