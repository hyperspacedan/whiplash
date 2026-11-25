import type http from "node:http";

function headerValue(req: http.IncomingMessage, name: string): string | null {
  const v = req.headers[name.toLowerCase()];
  const s = Array.isArray(v) ? v[0] : v;
  const t = s?.trim();
  return t ? t : null;
}

/**
 * The client's address. Only a header the deployment is known to set is
 * trusted: `TRUSTED_IP_HEADER`, or `true-client-ip` on Render. Otherwise the
 * socket address, so a spoofed `x-forwarded-for` never counts.
 */
export function clientIp(
  req: http.IncomingMessage,
  env: NodeJS.ProcessEnv,
): string {
  const custom = env.TRUSTED_IP_HEADER?.trim();
  const header = custom
    ? custom
    : env.RENDER === "true"
      ? "true-client-ip"
      : null;
  if (header) {
    const v = headerValue(req, header);
    if (v) return v;
  }
  return req.socket.remoteAddress ?? "unknown";
}

/** The comma-separated allowlist, trimmed; null (allow all) when unset or blank. */
export function parseAllowedOrigins(raw: string | undefined): string[] | null {
  const list = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
  return list.length > 0 ? list : null;
}

export function isOriginAllowed(
  origin: string | undefined,
  allowed: string[] | null,
): boolean {
  if (allowed === null) return true;
  return origin !== undefined && allowed.includes(origin);
}
