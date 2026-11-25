import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { gatewayToDb } from "../../../domain/critique/testing";
import { runRules } from "../../../domain/critique/rules";
import { CRITIC_ERROR_MESSAGES, CriticError } from "../../../critic/errors";
import type { CriticClient } from "../../../critic/types";
import { clientIp } from "../../../critic/routeSupport.server";

const LEAK = "sk-test-LEAKCHECK-123";

// The stub Anthropic client's behaviour, set per test.
const anthropic = vi.hoisted(() => ({
  complete: async (): Promise<unknown> => ({ issues: [] }),
  completed: 0,
  ping: async (): Promise<void> => {},
  calls: [] as Array<{ apiKey: string; model?: string }>,
}));

vi.mock("../../../critic/anthropic.server", async (orig) => {
  const real = await orig<typeof import("../../../critic/anthropic.server")>();
  return {
    ...real,
    createAnthropicClient: (o: { apiKey: string; model?: string }): CriticClient => {
      anthropic.calls.push(o);
      return {
        provider: "anthropic",
        model: o.model || "claude-opus-5-5",
        complete: () => {
          anthropic.completed++;
          return anthropic.complete();
        },
      };
    },
    pingAnthropic: () => anthropic.ping(),
  };
});

const { POST } = await import("./route");
const testRoute = await import("./test/route");

const ENV_KEYS = [
  "CRITIC_PROVIDER",
  "CRITIC_MOCK_DELAY_MS",
  "CRITIC_DEFAULT_PROVIDER",
  "CRITIC_DEFAULT_MODEL",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
];

let ipSeq = 0;
/** A fresh client IP per test, so the module-level limiter never couples tests. */
function freshIp(): string {
  ipSeq++;
  return `203.0.113.${ipSeq}`;
}

function req(
  body: unknown,
  opts: { key?: string; ip?: string; origin?: string; headers?: Record<string, string>; raw?: string; url?: string; contentType?: string | null } = {},
): Request {
  const headers: Record<string, string> = {};
  const contentType = opts.contentType === undefined ? "application/json" : opts.contentType;
  if (contentType !== null) headers["content-type"] = contentType;
  if (opts.key !== undefined) headers["x-critic-key"] = opts.key;
  if (opts.ip !== undefined) headers["x-test-ip"] = opts.ip;
  if (opts.origin !== undefined) headers.origin = opts.origin;
  Object.assign(headers, opts.headers);
  return new Request(opts.url ?? "http://x/api/critique", {
    method: "POST",
    headers,
    body: opts.raw ?? JSON.stringify(body),
  });
}

const topology = gatewayToDb();

let spies: MockInstance[] = [];

beforeEach(() => {
  for (const k of ENV_KEYS) vi.stubEnv(k, "");
  vi.stubEnv("TRUSTED_IP_HEADER", "x-test-ip");
  anthropic.complete = async () => ({ issues: [] });
  anthropic.ping = async () => {};
  anthropic.calls = [];
  anthropic.completed = 0;
  spies = (["log", "warn", "error", "info", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {}),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function consoleText(): string {
  return spies
    .flatMap((s) =>
      s.mock.calls.map((c) => c.map((a) => (typeof a === "string" ? a : JSON.stringify(a ?? null))).join(" ")),
    )
    .join("\n");
}

describe("POST /api/critique", () => {
  it("400 on invalid topology with the parseTopology message", async () => {
    const res = await POST(
      req({
        topology: { ...topology, nodes: "nope" },
        settings: { provider: "server" },
      }),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("bad_request");
    expect(body.error.message).toMatch(/^nodes: /);
  });

  it("400 on a malformed request (bad settings, invalid JSON, no body)", async () => {
    for (const r of [
      req({ topology, settings: { provider: "rules" } }),
      req({ topology }),
      req(null, { raw: "{not json" }),
      new Request("http://x/api/critique", { method: "POST", headers: { "content-type": "application/json" } }),
    ]) {
      const res = await POST(r);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toEqual({
        code: "bad_request",
        message: CRITIC_ERROR_MESSAGES.bad_request,
      });
    }
  });

  it("415 bad_request unless content-type is application/json, on both routes", async () => {
    vi.stubEnv("CRITIC_PROVIDER", "mock");
    const body = { topology, settings: { provider: "server" } };
    for (const contentType of [null, "text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "json"]) {
      for (const [post, url] of [
        [POST, "http://x/api/critique"],
        [testRoute.POST, "http://x/api/critique/test"],
      ] as const) {
        const res = await post(req(body, { contentType, url }));
        expect(res.status, `${url} ${contentType}`).toBe(415);
        expect((await res.json()).error).toEqual({ code: "bad_request", message: CRITIC_ERROR_MESSAGES.bad_request });
      }
    }
    for (const contentType of ["application/json; charset=utf-8", "Application/JSON"]) {
      expect((await POST(req(body, { contentType }))).status, contentType).toBe(200);
      expect((await testRoute.POST(req(body, { contentType, url: "http://x/api/critique/test" }))).status, contentType).toBe(200);
    }
  });

  it("413 on a 1 MiB + 1 byte body", async () => {
    const raw = " ".repeat(1_048_576 + 1);
    const res = await POST(req(null, { raw }));
    expect(res.status).toBe(413);
    expect((await res.json()).error.code).toBe("payload_too_large");
  });

  it("413 is decided by the bytes read, not a lying content-length", async () => {
    const big = new TextEncoder().encode(" ".repeat(1_048_577));
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < big.length; i += 65_536) c.enqueue(big.subarray(i, i + 65_536));
        c.close();
      },
    });
    const r = new Request("http://x/api/critique", {
      method: "POST",
      headers: { "content-length": "10", "content-type": "application/json" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    const res = await POST(r);
    expect(res.status).toBe(413);
  });

  it("mock env → provider mock and the merged unbounded issue", async () => {
    vi.stubEnv("CRITIC_PROVIDER", "mock");
    const res = await POST(req({ topology, settings: { provider: "server" } }, { ip: freshIp() }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.provider).toBe("mock");
    expect(body.model).toBe("mock");
    expect(typeof body.durationMs).toBe("number");
    const ut = body.issues.filter((c: { category: string }) => c.category === "unbounded_traffic");
    expect(ut).toHaveLength(1);
    expect(ut[0].sources).toEqual(["rule", "ai"]);
    expect(consoleText()).toMatch(/^critique provider=mock model=mock ms=\d+ code=ok$/);
  });

  it("mock env overrides a user anthropic choice with a key", async () => {
    vi.stubEnv("CRITIC_PROVIDER", "mock");
    const res = await POST(req({ topology, settings: { provider: "anthropic" } }, { key: LEAK }));
    expect((await res.json()).provider).toBe("mock");
    expect(anthropic.calls).toHaveLength(0);
  });

  it("user openai with http:// base → 400 blocked_url", async () => {
    const res = await POST(
      req(
        {
          topology,
          settings: {
            provider: "openai",
            baseUrl: "http://api.example.com/v1",
            model: "m",
          },
        },
        { key: LEAK },
      ),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual({
      code: "blocked_url",
      message: CRITIC_ERROR_MESSAGES.blocked_url,
    });
    expect(consoleText()).toMatch(/code=blocked_url$/);
  });

  it("server key path is rate-limited at the 11th call → 429 + Retry-After; user key path is not", async () => {
    vi.stubEnv("CRITIC_DEFAULT_PROVIDER", "anthropic");
    vi.stubEnv("ANTHROPIC_API_KEY", "server-key");
    const ip = freshIp();
    for (let i = 0; i < 10; i++) {
      const res = await POST(req({ topology, settings: { provider: "server" } }, { ip }));
      expect(res.status).toBe(200);
    }
    const limited = await POST(req({ topology, settings: { provider: "server" } }, { ip }));
    expect(limited.status).toBe(429);
    const retry = Number(limited.headers.get("retry-after"));
    expect(retry).toBeGreaterThan(0);
    const body = await limited.json();
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.retryAfterSec).toBe(retry);
    // The limited request never reached the provider.
    expect(anthropic.completed).toBe(10);

    // Another IP is unaffected; the same IP with its own key is not limited.
    expect((await POST(req({ topology, settings: { provider: "server" } }, { ip: freshIp() }))).status).toBe(200);
    for (let i = 0; i < 12; i++) {
      const res = await POST(req({ topology, settings: { provider: "anthropic" } }, { ip, key: "sk-user" }));
      expect(res.status).toBe(200);
    }
  });

  it("no provider → provider 'rules' with rule findings only", async () => {
    const res = await POST(req({ topology, settings: { provider: "server" } }, { ip: freshIp() }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.provider).toBe("rules");
    expect(body.model).toBeNull();
    expect(body.issues.map((c: { fingerprint: string }) => c.fingerprint)).toEqual(
      runRules(topology).map((f) => f.fingerprint),
    );
    expect(body.issues.every((c: { sources: string[] }) => c.sources.join() === "rule")).toBe(true);
    expect(consoleText()).toMatch(/^critique provider=rules model=- ms=\d+ code=ok$/);
  });

  describe("key hygiene", () => {
    const timeout = () => {
      const e = new Error(`request with ${LEAK} timed out`);
      e.name = "TimeoutError";
      return e;
    };
    const modes: Array<[string, () => unknown, number, string]> = [
      ["upstream 401", () => new CriticError("unauthorized"), 401, "unauthorized"],
      [
        "a 401-shaped raw error",
        () => Object.assign(new Error(`401 bad key ${LEAK}`), { status: 401 }),
        502,
        "network",
      ],
      ["a 500 CriticError('network')", () => new CriticError("network"), 502, "network"],
      ["a raw Error carrying the key", () => new Error(`upstream said ${LEAK}`), 502, "network"],
      ["a timeout", timeout, 504, "timed_out"],
      ["a non-Error throw", () => `string ${LEAK}`, 502, "network"],
    ];

    it.each(modes)("%s", async (_name, make, status, code) => {
      anthropic.complete = async () => {
        throw make();
      };
      const res = await POST(
        req(
          {
            topology,
            settings: { provider: "anthropic", model: "claude-opus-5-5" },
          },
          { key: LEAK },
        ),
      );
      expect(anthropic.calls.at(-1)?.apiKey).toBe(LEAK);
      expect(res.status).toBe(status);
      const text = await res.text();
      expect(text).not.toContain(LEAK);
      expect(JSON.parse(text).error).toEqual({
        code,
        message: CRITIC_ERROR_MESSAGES[code as keyof typeof CRITIC_ERROR_MESSAGES],
      });
      for (const [k, v] of res.headers) expect(`${k}: ${v}`).not.toContain(LEAK);
      const logged = consoleText();
      expect(logged).not.toContain(LEAK);
      expect(logged).toMatch(new RegExp(`^critique provider=anthropic model=claude-opus-5-5 ms=\\d+ code=${code}$`));
    });

    it("the test route never echoes or logs the key either", async () => {
      anthropic.ping = async () => {
        throw new Error(`denied ${LEAK}`);
      };
      const res = await testRoute.POST(
        req({ settings: { provider: "anthropic" } }, { key: LEAK, url: "http://x/api/critique/test" }),
      );
      expect(res.status).toBe(502);
      expect(await res.text()).not.toContain(LEAK);
      expect(consoleText()).not.toContain(LEAK);
    });
  });

  it("a client disconnect is reported as network, not an upstream timeout", async () => {
    anthropic.complete = () =>
      new Promise((_resolve, reject) => {
        ac.abort();
        reject(new DOMException("aborted", "AbortError"));
      });
    const ac = new AbortController();
    const r = new Request("http://x/api/critique", {
      method: "POST",
      headers: { "content-type": "application/json", "x-critic-key": LEAK },
      body: JSON.stringify({ topology, settings: { provider: "anthropic" } }),
      signal: ac.signal,
    });
    const res = await POST(r);
    expect(res.status).toBe(502);
    expect((await res.json()).error.code).toBe("network");
    expect(consoleText()).toMatch(/^critique provider=anthropic model=claude-opus-5-5 ms=\d+ code=network$/);
  });

  it("an upstream timeout with the client still connected stays timed_out", async () => {
    anthropic.complete = async () => {
      throw new DOMException("timed out", "TimeoutError");
    };
    const res = await POST(req({ topology, settings: { provider: "anthropic" } }, { key: "k" }));
    expect(res.status).toBe(504);
    expect((await res.json()).error.code).toBe("timed_out");
  });

  it("the test route also reports a client disconnect as network", async () => {
    const ac = new AbortController();
    anthropic.ping = async () => {
      ac.abort();
      throw new DOMException("aborted", "AbortError");
    };
    const r = new Request("http://x/api/critique/test", {
      method: "POST",
      headers: { "content-type": "application/json", "x-critic-key": "k" },
      body: JSON.stringify({ settings: { provider: "anthropic" } }),
      signal: ac.signal,
    });
    const res = await testRoute.POST(r);
    expect(res.status).toBe(502);
    expect((await res.json()).error.code).toBe("network");
  });

  it("logs exactly one line per request", async () => {
    await POST(req({ topology, settings: { provider: "server" } }));
    await POST(req(null, { raw: "{" }));
    const lines = consoleText().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^critique provider=- model=- ms=\d+ code=bad_request$/);
  });

  it("exports the Node runtime and force-dynamic segment config", async () => {
    const mod = await import("./route");
    expect(mod.runtime).toBe("nodejs");
    expect(mod.dynamic).toBe("force-dynamic");
    expect(testRoute.runtime).toBe("nodejs");
    expect(testRoute.dynamic).toBe("force-dynamic");
  });
});

describe("POST /api/critique/test", () => {
  const url = "http://x/api/critique/test";

  it("mock → ok immediately", async () => {
    vi.stubEnv("CRITIC_PROVIDER", "mock");
    const res = await testRoute.POST(req({ settings: { provider: "server" } }, { url }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      provider: "mock",
      model: "mock",
    });
  });

  it("no provider → ok with provider rules", async () => {
    const res = await testRoute.POST(req({ settings: { provider: "server" } }, { url }));
    expect(await res.json()).toEqual({
      ok: true,
      provider: "rules",
      model: null,
    });
  });

  it("user anthropic → pings and reports the model", async () => {
    const res = await testRoute.POST(
      req({ settings: { provider: "anthropic", model: "claude-opus-5" } }, { url, key: "k" }),
    );
    expect(await res.json()).toEqual({
      ok: true,
      provider: "anthropic",
      model: "claude-opus-5",
    });
  });

  it("maps a ping failure to its error status", async () => {
    anthropic.ping = async () => {
      throw new CriticError("unauthorized");
    };
    const res = await testRoute.POST(req({ settings: { provider: "anthropic" } }, { url, key: "k" }));
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("unauthorized");
  });

  it("user openai with a private base → blocked_url", async () => {
    const res = await testRoute.POST(
      req(
        {
          settings: {
            provider: "openai",
            baseUrl: "https://192.168.1.10/v1",
            model: "m",
          },
        },
        { url, key: "k" },
      ),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("blocked_url");
  });
});

describe("origin check", () => {
  const body = () => ({ topology, settings: { provider: "server" } });
  const routes = [
    [POST, "http://x/api/critique"],
    [testRoute.POST, "http://x/api/critique/test"],
  ] as const;

  it("403 bad_request for a foreign Origin on both routes, never reading the body", async () => {
    vi.stubEnv("CRITIC_PROVIDER", "mock");
    for (const [post, url] of routes) {
      let cancelled = false;
      const stream = new ReadableStream<Uint8Array>({
        cancel() {
          cancelled = true;
        },
      });
      const r = new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://evil.test" },
        body: stream,
        duplex: "half",
      } as RequestInit);
      const res = await post(r);
      expect(res.status, url).toBe(403);
      expect((await res.json()).error).toEqual({ code: "bad_request", message: CRITIC_ERROR_MESSAGES.bad_request });
      expect(cancelled, url).toBe(true); // cancelled unread, not consumed
    }
  });

  it("passes a same-origin request (direct and behind forwarded headers) and no Origin", async () => {
    vi.stubEnv("CRITIC_PROVIDER", "mock");
    for (const [post, url] of routes) {
      expect((await post(req(body(), { url, origin: "http://x" }))).status, url).toBe(200);
      expect((await post(req(body(), { url }))).status, url).toBe(200);
      const fwd = { "x-forwarded-proto": "https", "x-forwarded-host": "app.example" };
      expect((await post(req(body(), { url, origin: "https://app.example", headers: fwd }))).status, url).toBe(200);
      expect((await post(req(body(), { url, origin: "http://x", headers: fwd }))).status, url).toBe(403);
    }
  });
});

describe("clientIp", () => {
  const r = (h: Record<string, string>) => new Request("http://x/", { headers: h });
  const both = { "x-real-ip": "1.1.1.1", "x-forwarded-for": "9.9.9.9" };

  it("uses x-real-ip on Vercel and ignores x-forwarded-for", () => {
    expect(clientIp(r(both), { VERCEL: "1" })).toBe("1.1.1.1");
  });
  it("TRUSTED_IP_HEADER beats VERCEL", () => {
    expect(clientIp(r({ ...both, "x-a": "2.2.2.2" }), { VERCEL: "1", TRUSTED_IP_HEADER: "x-a" })).toBe("2.2.2.2");
  });
  it("no env → local, even with x-forwarded-for", () => {
    expect(clientIp(r(both), {})).toBe("local");
  });
});

describe("user-key rate limit", () => {
  it("allows 60 per IP across both routes, then 429 with retry-after; other IPs are unaffected", async () => {
    vi.stubEnv("CRITIC_PROVIDER", "mock");
    const ip = freshIp();
    const url = "http://x/api/critique/test";
    for (let i = 0; i < 60; i++) {
      const res =
        i % 2 === 0
          ? await POST(req({ topology, settings: { provider: "anthropic" } }, { ip, key: "sk-user" }))
          : await testRoute.POST(req({ settings: { provider: "anthropic" } }, { ip, key: "sk-user", url }));
      expect(res.status, `request ${i + 1}`).toBe(200);
    }
    const limited = await POST(req({ topology, settings: { provider: "anthropic" } }, { ip, key: "sk-user" }));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await limited.json()).error.code).toBe("rate_limited");
    const limitedTest = await testRoute.POST(req({ settings: { provider: "anthropic" } }, { ip, key: "sk-user", url }));
    expect(limitedTest.status).toBe(429);

    const other = await POST(req({ topology, settings: { provider: "anthropic" } }, { ip: freshIp(), key: "sk-user" }));
    expect(other.status).toBe(200);
  });
});
