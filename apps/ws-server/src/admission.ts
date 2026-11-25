import type http from "node:http";
import { isIPv6 } from "node:net";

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

/** An IPv6 address's eight 16-bit groups; an embedded IPv4 tail becomes the last two. */
function ipv6Groups(addr: string): number[] {
  let s = addr;
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    s = `${s.slice(0, v4.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = s.split("::");
  const parse = (part: string | undefined) =>
    part ? part.split(":").map((h) => parseInt(h, 16)) : [];
  const front = parse(head);
  const back = parse(tail);
  const zeros = tail === undefined ? [] : Array(8 - front.length - back.length).fill(0);
  return [...front, ...zeros, ...back];
}

/**
 * The key per-IP limits count `ip` under. An IPv6 client usually controls a
 * whole /64, so IPv6 addresses are grouped by their /64 prefix. IPv4,
 * IPv4-mapped IPv6 and anything that isn't an address are kept as they are.
 */
export function ipBucket(ip: string): string {
  const addr = ip.split("%")[0];
  if (!isIPv6(addr)) return ip;
  const groups = ipv6Groups(addr);
  const mapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  if (mapped) return ip;
  return `${groups.slice(0, 4).map((g) => g.toString(16)).join(":")}::/64`;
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
