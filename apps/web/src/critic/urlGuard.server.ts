import "server-only";
import dns, { type LookupAddress, type LookupOptions } from "node:dns";
import { isIP } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { CriticError } from "./errors";

/*
 * Spec §5.8 "Outbound URL guard", as refined by design §3.4 (B): the hostname is checked up front
 * (https only, no userinfo, no localhost, no IP literal in a blocked range), and the address check
 * is enforced again at connect time by an undici Agent whose `connect.lookup` rejects blocked
 * addresses. Checking at connect time closes the DNS-rebinding gap of resolve-then-fetch.
 * The server's own env-configured OPENAI_BASE_URL is trusted and does not come through here.
 */

/** [network, prefix length] in host byte order. */
const BLOCKED_V4: ReadonlyArray<readonly [number, number]> = [
  [ip4("0.0.0.0"), 8], // "this network"
  [ip4("10.0.0.0"), 8], // RFC 1918
  [ip4("100.64.0.0"), 10], // CGNAT
  [ip4("127.0.0.0"), 8], // loopback
  [ip4("169.254.0.0"), 16], // link-local, incl. cloud metadata
  [ip4("172.16.0.0"), 12], // RFC 1918
  [ip4("192.0.0.0"), 24], // IETF protocol assignments
  [ip4("192.168.0.0"), 16], // RFC 1918
  [ip4("198.18.0.0"), 15], // benchmarking
  [ip4("224.0.0.0"), 4], // multicast
  [ip4("240.0.0.0"), 4], // reserved, incl. 255.255.255.255
];

function ip4(s: string): number {
  const p = s.split(".").map(Number);
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}

function blockedV4(n: number): boolean {
  if (n === 0xffffffff) return true;
  return BLOCKED_V4.some(([net, len]) => {
    const mask = len === 0 ? 0 : (0xffffffff << (32 - len)) >>> 0;
    return ((n & mask) >>> 0) === net;
  });
}

/** Eight 16-bit groups of a valid IPv6 address (dotted IPv4 tail and zone id supported). */
function ip6Groups(s: string): number[] | null {
  let str = s;
  const pct = str.indexOf("%");
  if (pct !== -1) str = str.slice(0, pct);
  // A dotted IPv4 tail (::ffff:10.0.0.1) becomes two hex groups (::ffff:a00:1).
  const lastColon = str.lastIndexOf(":");
  const last = str.slice(lastColon + 1);
  if (last.includes(".")) {
    if (isIP(last) !== 4) return null;
    const n = ip4(last);
    str = `${str.slice(0, lastColon + 1)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = str.split("::");
  if (halves.length > 2) return null;
  const parse = (h: string) => (h === "" ? [] : h.split(":").map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN)));
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const fixed = head.length + rest.length;
  if (halves.length === 1 ? fixed !== 8 : fixed > 7) return null;
  const groups = [...head, ...new Array<number>(8 - fixed).fill(0), ...rest];
  if (groups.some((g) => Number.isNaN(g))) return null;
  return groups;
}

function blockedV6(g: number[]): boolean {
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  const low32 = ((g[6] << 16) | g[7]) >>> 0;
  if (zero(0, 7) && (g[7] === 0 || g[7] === 1)) return true; // :: and ::1
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (zero(0, 6)) return blockedV4(low32); // ::a.b.c.d IPv4-compatible (deprecated)
  if (zero(0, 5) && g[5] === 0xffff) return blockedV4(low32); // ::ffff:a.b.c.d IPv4-mapped
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return blockedV4(low32); // ::ffff:0:a.b.c.d IPv4-translated
  if (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)) return blockedV4(low32); // 64:ff9b::/96 NAT64
  // 64:ff9b:1::/48 local-use NAT64 (RFC 8215) is never globally routed, and where the IPv4 address
  // sits depends on the operator's prefix length (/48 to /96, RFC 6052), so the whole /48 is blocked.
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return true;
  if (g[0] === 0x2002) return blockedV4(((g[1] << 16) | g[2]) >>> 0); // 2002::/16 6to4, IPv4 in bits 16–47
  return false;
}

/** True when `ip` is in a blocked range, or is not an IP address at all (fails closed). */
export function isBlockedAddress(ip: string): boolean {
  const bare = ip.startsWith("[") && ip.endsWith("]") ? ip.slice(1, -1) : ip;
  const fam = isIP(bare);
  if (fam === 4) return blockedV4(ip4(bare));
  if (fam === 6) {
    const g = ip6Groups(bare.toLowerCase());
    return g === null ? true : blockedV6(g);
  }
  return true;
}

/** Up-front check of a user-supplied base URL. Throws `CriticError('blocked_url')`. */
export function assertAllowedBaseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CriticError("blocked_url");
  }
  if (url.protocol !== "https:") throw new CriticError("blocked_url");
  if (url.username !== "" || url.password !== "") throw new CriticError("blocked_url");
  // A query or fragment would corrupt `{base}/chat/completions` joining. An empty `?` or `#`
  // leaves `search`/`hash` empty, so the raw string is checked too.
  if (url.search !== "" || url.hash !== "" || raw.includes("?") || raw.includes("#")) {
    throw new CriticError("blocked_url");
  }
  // WHATWG URL already lowercases and normalises numeric IPv4 forms (0x7f.1 → 127.0.0.1).
  const host = url.hostname.replace(/\.+$/, "");
  if (host === "" || host === "localhost" || host.endsWith(".localhost")) throw new CriticError("blocked_url");
  const bare = host.startsWith("[") ? host.slice(1, -1) : host;
  if (isIP(bare) !== 0 && isBlockedAddress(bare)) throw new CriticError("blocked_url");
  return url;
}

type AllCallback = (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void;
/** The `all: true` form of `dns.lookup`, injectable for tests. */
export type Resolver = (hostname: string, options: LookupOptions & { all: true }, callback: AllCallback) => void;

/** Callback shapes of `dns.lookup`: `all: true` gets the array, otherwise `(address, family)`. */
type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;
export type GuardedLookup = (hostname: string, options: LookupOptions | number | undefined, callback: LookupCallback) => void;

const defaultResolver: Resolver = (hostname, options, callback) => dns.lookup(hostname, options, callback);

/**
 * A `dns.lookup`-compatible function that resolves every address and errors with
 * `CriticError('blocked_url')` when any of them is blocked (or none came back).
 */
export function createGuardedLookup(resolve: Resolver = defaultResolver): GuardedLookup {
  return (hostname, options, callback) => {
    const opts: LookupOptions = typeof options === "number" ? { family: options } : { ...(options ?? {}) };
    const wantAll = opts.all === true;
    resolve(hostname, { ...opts, all: true }, (err, addresses) => {
      if (err) return callback(err, wantAll ? [] : "");
      const list = addresses ?? [];
      if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) {
        const blocked = new CriticError("blocked_url") as CriticError & NodeJS.ErrnoException;
        return callback(blocked, wantAll ? [] : "");
      }
      if (wantAll) return callback(null, list);
      callback(null, list[0].address, list[0].family);
    });
  };
}

export const guardedLookup: GuardedLookup = createGuardedLookup();

/** A new undici Agent that re-checks every resolved address at connect time. */
export function createGuardedDispatcher(): Agent {
  return new Agent({ connect: { lookup: guardedLookup as unknown as typeof dns.lookup } });
}

let sharedDispatcher: Agent | null = null;

/** The process-wide guarded Agent, created on first use, so its connection pool is reused. */
export function getGuardedDispatcher(): Agent {
  if (sharedDispatcher === null || sharedDispatcher.closed || sharedDispatcher.destroyed) {
    sharedDispatcher = createGuardedDispatcher();
  }
  return sharedDispatcher;
}

/**
 * `fetch` and `init` for a server-side OpenAI-compatible client talking to a user-supplied URL:
 * undici's own fetch (npm undici's Agent with Node's global fetch risks a version mismatch), the
 * shared guarded dispatcher, and `redirect: 'manual'`. Manual mode hands back the real 3xx
 * Response without following it, and the client maps any 3xx to `blocked_url`.
 */
export function createGuardedFetchOptions(): { fetch: typeof fetch; init: RequestInit } {
  const init = { dispatcher: getGuardedDispatcher(), redirect: "manual" } as unknown as RequestInit;
  return { fetch: undiciFetch as unknown as typeof fetch, init };
}
