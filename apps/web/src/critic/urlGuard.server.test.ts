import type { LookupAddress } from "node:dns";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { describe, expect, it } from "vitest";
import { CriticError } from "./errors";
import { createOpenAiCompatClient } from "./openaiCompat";
import {
  assertAllowedBaseUrl,
  createGuardedDispatcher,
  createGuardedFetchOptions,
  createGuardedLookup,
  getGuardedDispatcher,
  isBlockedAddress,
} from "./urlGuard.server";

describe("isBlockedAddress", () => {
  const rows: Array<[string, boolean]> = [
    // 0/8
    ["0.0.0.0", true],
    ["0.255.255.255", true],
    ["1.0.0.0", false],
    // 10/8
    ["9.255.255.255", false],
    ["10.0.0.0", true],
    ["10.255.255.255", true],
    ["11.0.0.0", false],
    // 100.64/10
    ["100.63.255.255", false],
    ["100.64.0.0", true],
    ["100.127.255.255", true],
    ["100.128.0.0", false],
    // 127/8
    ["126.255.255.255", false],
    ["127.0.0.1", true],
    ["127.255.255.255", true],
    ["128.0.0.0", false],
    // 169.254/16
    ["169.253.255.255", false],
    ["169.254.0.0", true],
    ["169.254.169.254", true],
    ["169.255.0.0", false],
    // 172.16/12
    ["172.15.255.255", false],
    ["172.16.0.0", true],
    ["172.31.255.255", true],
    ["172.32.0.0", false],
    // 192.0.0/24
    ["191.255.255.255", false],
    ["192.0.0.0", true],
    ["192.0.0.255", true],
    ["192.0.1.0", false],
    // 192.168/16
    ["192.167.255.255", false],
    ["192.168.0.0", true],
    ["192.168.255.255", true],
    ["192.169.0.0", false],
    // 198.18/15
    ["198.17.255.255", false],
    ["198.18.0.0", true],
    ["198.19.255.255", true],
    ["198.20.0.0", false],
    // 224/4 and 240/4 (which includes 255.255.255.255)
    ["223.255.255.255", false],
    ["224.0.0.0", true],
    ["239.255.255.255", true],
    ["240.0.0.0", true],
    ["255.255.255.254", true],
    ["255.255.255.255", true],
    // public
    ["8.8.8.8", false],
    ["104.18.0.1", false],
    // IPv6 exact
    ["::", true],
    ["::1", true],
    // ::a.b.c.d IPv4-compatible (deprecated) → embedded IPv4 ([::127.0.0.1] normalises to [::7f00:1])
    ["::2", true], // 0.0.0.2, in 0/8
    ["::127.0.0.1", true],
    ["::7f00:1", true],
    ["::a00:1", true],
    ["::169.254.169.254", true],
    ["::8.8.8.8", false],
    ["::808:808", false],
    // ::ffff:0:a.b.c.d IPv4-translated → embedded IPv4
    ["::ffff:0:10.0.0.1", true],
    ["::ffff:0:a00:1", true],
    ["::ffff:0:127.0.0.1", true],
    ["::ffff:0:8.8.8.8", false],
    // fc00::/7
    ["fbff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", false],
    ["fc00::", true],
    ["fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", true],
    ["fe00::", false],
    // fe80::/10
    ["fe7f:ffff:ffff:ffff:ffff:ffff:ffff:ffff", false],
    ["fe80::", true],
    ["FE80::1%eth0", true],
    ["febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff", true],
    // fec0::/10 site-local (deprecated)
    ["fec0::", true],
    ["fec0::1", true],
    ["feff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", true],
    // ff00::/8
    ["ff00::", true],
    ["ff02::1", true],
    // ::ffff:a.b.c.d (dotted and hex forms) → embedded IPv4
    ["::ffff:10.0.0.1", true],
    ["::ffff:a00:1", true],
    ["::ffff:127.0.0.1", true],
    ["::ffff:8.8.8.8", false],
    ["::ffff:808:808", false],
    // 64:ff9b::/96 → embedded IPv4
    ["64:ff9b::169.254.169.254", true],
    ["64:ff9b::a9fe:a9fe", true],
    ["64:ff9b::8.8.8.8", false],
    ["64:ff9b:0:1::a00:1", false], // outside both NAT64 prefixes: no embedded check applies
    // 64:ff9b:1::/48 local-use NAT64: blocked outright
    ["64:ff9b:1::", true],
    ["64:ff9b:1::808:808", true],
    ["64:ff9b:1:ffff:ffff:ffff:ffff:ffff", true],
    ["64:ff9b:2::", false],
    // 2002::/16 6to4 → IPv4 in bits 16–47
    ["2002:a00:1::", true], // 10.0.0.1
    ["2002:7f00:1::1", true], // 127.0.0.1
    ["2002:a9fe:a9fe::", true], // 169.254.169.254
    ["2002:c0a8:101:1::1", true], // 192.168.1.1
    ["2002:808:808::1", false], // 8.8.8.8
    ["2001:ffff::", false],
    ["2003::", false],
    // public v6
    ["2606:4700::6810:1", false],
    ["2001:4860:4860::8888", false],
    // garbage fails closed
    ["not-an-ip", true],
    ["", true],
  ];
  it.each(rows)("%s → blocked=%s", (ip, blocked) => {
    expect(isBlockedAddress(ip)).toBe(blocked);
  });
});

describe("assertAllowedBaseUrl", () => {
  const blocked = [
    "http://api.openai.com",
    "https://user:p@x.com",
    "https://user@x.com",
    "https://localhost",
    "https://localhost./v1",
    "https://api.localhost",
    "https://127.0.0.1",
    "https://[::1]",
    "https://[::ffff:10.0.0.1]",
    "https://[::127.0.0.1]",
    "https://[::ffff:0:10.0.0.1]",
    "https://[2002:a9fe:a9fe::1]",
    "https://[64:ff9b:1::1]",
    "https://[fec0::1]",
    "https://169.254.169.254",
    // a query or fragment, even an empty one, would corrupt the endpoint join
    "https://api.openai.com/v1?x=1",
    "https://api.openai.com/v1?",
    "https://api.openai.com/v1#frag",
    "https://api.openai.com/v1#",
    "https://api.openai.com/v1/?x=1#y",
    "https://0x7f.1",
    "https://10.1",
    "ftp://example.com",
    "not a url",
  ];
  it.each(blocked)("rejects %s", (raw) => {
    expect(() => assertAllowedBaseUrl(raw)).toThrow(CriticError);
    try {
      assertAllowedBaseUrl(raw);
    } catch (e) {
      expect((e as CriticError).code).toBe("blocked_url");
    }
  });

  it.each(["https://api.openai.com/v1", "https://openrouter.ai/api/v1", "https://8.8.8.8/v1"])("accepts %s", (raw) => {
    const u = assertAllowedBaseUrl(raw);
    expect(u).toBeInstanceOf(URL);
    expect(u.protocol).toBe("https:");
  });
});

type Resolver = (h: string, o: { all: true }, cb: (e: NodeJS.ErrnoException | null, a: LookupAddress[]) => void) => void;
const resolver =
  (addrs: LookupAddress[]): Resolver =>
  (_h, _o, cb) =>
    cb(null, addrs);

function lookupAll(lookup: ReturnType<typeof createGuardedLookup>, host: string) {
  return new Promise<{ err: unknown; addrs: unknown }>((resolve) =>
    lookup(host, { all: true }, (err: unknown, addrs: unknown) => resolve({ err, addrs })),
  );
}
function lookupOne(lookup: ReturnType<typeof createGuardedLookup>, host: string) {
  return new Promise<{ err: unknown; address: unknown; family: unknown }>((resolve) =>
    lookup(host, {}, (err: unknown, address: unknown, family: unknown) => resolve({ err, address, family })),
  );
}

describe("guardedLookup", () => {
  it("errors when a hostname resolves to 10.0.0.5", async () => {
    const lookup = createGuardedLookup(resolver([{ address: "10.0.0.5", family: 4 }]));
    const all = await lookupAll(lookup, "evil.example");
    expect(all.err).toBeInstanceOf(CriticError);
    expect((all.err as CriticError).code).toBe("blocked_url");
    const one = await lookupOne(lookup, "evil.example");
    expect((one.err as CriticError).code).toBe("blocked_url");
  });

  it("errors when any of several addresses is blocked", async () => {
    const lookup = createGuardedLookup(
      resolver([
        { address: "8.8.8.8", family: 4 },
        { address: "fd00::1", family: 6 },
      ]),
    );
    expect(((await lookupAll(lookup, "mixed.example")).err as CriticError).code).toBe("blocked_url");
  });

  it("passes public addresses through in both callback forms", async () => {
    const addrs = [
      { address: "8.8.8.8", family: 4 },
      { address: "2001:4860:4860::8888", family: 6 },
    ];
    const lookup = createGuardedLookup(resolver(addrs));
    const all = await lookupAll(lookup, "ok.example");
    expect(all.err).toBeNull();
    expect(all.addrs).toEqual(addrs);
    const one = await lookupOne(lookup, "ok.example");
    expect(one).toEqual({ err: null, address: "8.8.8.8", family: 4 });
  });

  it("propagates resolver errors and fails closed on an empty answer", async () => {
    const enotfound = Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
    const failing: Resolver = (_h, _o, cb) => cb(enotfound, []);
    expect((await lookupAll(createGuardedLookup(failing), "x")).err).toBe(enotfound);
    expect((await lookupAll(createGuardedLookup(resolver([])), "x")).err).toBeInstanceOf(CriticError);
  });
});

describe("guarded dispatcher and fetch options", () => {
  it("createGuardedDispatcher returns an undici Agent", async () => {
    const d = createGuardedDispatcher();
    expect(d).toBeInstanceOf(Agent);
    await d.close();
  });

  it("getGuardedDispatcher is one lazily created Agent: two calls return the same dispatcher", () => {
    const a = getGuardedDispatcher();
    expect(a).toBeInstanceOf(Agent);
    expect(getGuardedDispatcher()).toBe(a);
    const x = createGuardedFetchOptions().init as { dispatcher?: unknown };
    const y = createGuardedFetchOptions().init as { dispatcher?: unknown };
    expect(x.dispatcher).toBe(a);
    expect(y.dispatcher).toBe(a);
  });

  it("the client passes redirect: 'manual' and the shared dispatcher in init", async () => {
    const opts = createGuardedFetchOptions();
    expect(opts.init.redirect).toBe("manual");
    expect(typeof opts.fetch).toBe("function");

    const seen: RequestInit[] = [];
    const fetch = (async (_u: string | URL, init?: RequestInit) => {
      seen.push(init!);
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"issues":[]}' } }] }));
    }) as typeof globalThis.fetch;
    const client = createOpenAiCompatClient({ baseUrl: "https://api.example.com/v1", model: "m", fetch, init: opts.init });
    await client.complete({ system: "s", user: "u", view: {} as never }, new AbortController().signal);
    expect(seen[0].redirect).toBe("manual");
    expect((seen[0] as { dispatcher?: unknown }).dispatcher).toBe(getGuardedDispatcher());
  });

  it("a 302 response is not followed: real undici with redirect 'manual' hands back the 302, mapped to blocked_url in one request", async () => {
    let hits = 0;
    const srv = http.createServer((_q, r) => {
      hits++;
      r.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
      r.end();
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    try {
      const port = (srv.address() as AddressInfo).port;
      // Plain undici fetch (no guarded dispatcher: the test server is on loopback) with the guard's init mode.
      const client = createOpenAiCompatClient({
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: "m",
        fetch: undiciFetch as unknown as typeof fetch,
        init: { redirect: createGuardedFetchOptions().init.redirect },
      });
      await expect(client.complete({ system: "s", user: "u", view: {} as never }, new AbortController().signal)).rejects.toMatchObject({
        code: "blocked_url",
      });
      expect(hits).toBe(1);
    } finally {
      srv.close();
    }
  });

  it("undici's fetch through the guarded dispatcher refuses a host resolving to loopback at connect time", async () => {
    // Real undici, no network: `localhost` resolves from /etc/hosts and the guard rejects it
    // during connect, before TLS. The CriticError travels as the fetch TypeError's cause.
    const opts = createGuardedFetchOptions();
    const client = createOpenAiCompatClient({ baseUrl: "https://localhost:8443/v1", model: "m", fetch: opts.fetch, init: opts.init });
    await expect(client.complete({ system: "s", user: "u", view: {} as never }, new AbortController().signal)).rejects.toMatchObject({
      code: "blocked_url",
    });
  });
});
