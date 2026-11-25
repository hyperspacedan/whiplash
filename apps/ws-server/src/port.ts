export const DEFAULT_PORT = 1234;

/**
 * The listen port from a `WS_PORT` value: unset or blank means the default,
 * `0` means any free port, and anything that is not a decimal integer in
 * 0–65535 is null (invalid).
 */
export function parsePort(raw: string | undefined): number | null {
  const s = raw?.trim() ?? "";
  if (s === "") return DEFAULT_PORT;
  if (!/^\d+$/.test(s)) return null;
  const port = Number(s);
  return port <= 65535 ? port : null;
}

/** The listen port: `WS_PORT`, else the platform's `PORT`, else the default; null if invalid. */
export function resolvePort(env: NodeJS.ProcessEnv): number | null {
  const ws = env.WS_PORT?.trim();
  if (ws) return parsePort(ws);
  return parsePort(env.PORT);
}
