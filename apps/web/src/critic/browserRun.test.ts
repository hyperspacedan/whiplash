import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseTopology, type Topology } from "../domain/topology";
import { CriticError } from "./errors";
import { runFromBrowser, testFromBrowser } from "./browserRun";
import { PRESETS, type CriticSettings } from "./settings";

const raw = readFileSync(path.join(__dirname, "../../e2e/fixtures/gateway-postgres.json"), "utf8");
const parsed = parseTopology(JSON.parse(raw));
if (!parsed.ok) throw new Error(parsed.error);
const TOPOLOGY: Topology = parsed.topology;

const KEY = "sk-unit-SECRET-42";

type Call = { url: string; init: RequestInit };

function stubFetch(answer: (url: string) => Response | Error) {
  const calls: Call[] = [];
  const fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const a = answer(String(url));
    if (a instanceof Error) throw a;
    return a;
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const completion = (content: unknown) => json({ choices: [{ message: { role: "assistant", content: JSON.stringify(content) } }] });

const settings = (over: Partial<CriticSettings>): CriticSettings => ({
  version: 1,
  provider: "rules",
  baseUrl: "",
  model: "",
  apiKey: "",
  ...over,
});

const LOCAL = settings({ provider: "openai", baseUrl: PRESETS.ollama.baseUrl, model: "llama3.1" });
const REMOTE = settings({ provider: "openai", baseUrl: PRESETS.openrouter.baseUrl, model: PRESETS.openrouter.model, apiKey: KEY });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(CriticError);
    return (e as CriticError).code;
  }
  throw new Error("expected rejection");
}

const headerOf = (c: Call, name: string) => new Headers(c.init.headers).get(name);

describe("runFromBrowser", () => {
  it("rules never fetches", async () => {
    const { fetch, calls } = stubFetch(() => new Error("must not fetch"));
    const r = await runFromBrowser(TOPOLOGY, settings({ provider: "rules", apiKey: KEY }), { fetch });
    expect(calls).toHaveLength(0);
    expect(r.provider).toBe("rules");
    expect(r.issues.map((i) => i.fingerprint).sort()).toEqual(["spof:fx-db", "unbounded_traffic:fx-db,fx-gw"]);
    expect(r.issues.every((i) => i.sources.join() === "rule")).toBe(true);
  });

  it("local openai never calls /api/critique", async () => {
    const { fetch, calls } = stubFetch(() => completion({ issues: [] }));
    const r = await runFromBrowser(TOPOLOGY, LOCAL, { fetch });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.url.startsWith("http://localhost:11434/v1/"))).toBe(true);
    expect(calls.some((c) => c.url.includes("/api/critique"))).toBe(false);
    expect(r.provider).toBe("openai");
    expect(r.model).toBe("llama3.1");
  });

  it("local openai sends no key, even one left over from a remote preset", async () => {
    const { fetch, calls } = stubFetch(() => completion({ issues: [] }));
    await runFromBrowser(TOPOLOGY, { ...LOCAL, apiKey: KEY }, { fetch });
    for (const c of calls) {
      expect(headerOf(c, "authorization")).toBeNull();
      expect(JSON.stringify(c.init.body ?? "")).not.toContain(KEY);
    }
  });

  it("TypeError on local → cors_or_unreachable", async () => {
    const { fetch } = stubFetch(() => new TypeError("Failed to fetch"));
    expect(await code(runFromBrowser(TOPOLOGY, LOCAL, { fetch }))).toBe("cors_or_unreachable");
  });

  it("other local failures keep their code", async () => {
    const { fetch } = stubFetch(() => json({}, 401));
    expect(await code(runFromBrowser(TOPOLOGY, LOCAL, { fetch }))).toBe("unauthorized");
  });

  it("remote sends x-critic-key header and no key in body", async () => {
    const result = { issues: [], provider: "openai", model: PRESETS.openrouter.model, durationMs: 5 };
    const { fetch, calls } = stubFetch(() => json(result));
    const r = await runFromBrowser(TOPOLOGY, REMOTE, { fetch });
    expect(r).toEqual(result);
    expect(calls).toHaveLength(1);
    const [c] = calls;
    expect(c.url).toBe("/api/critique");
    expect(c.init.method).toBe("POST");
    expect(headerOf(c, "x-critic-key")).toBe(KEY);
    expect(headerOf(c, "content-type")).toBe("application/json");
    expect(c.init.body).not.toContain(KEY);
    expect(c.url).not.toContain(KEY);
    expect(JSON.parse(c.init.body as string)).toEqual({
      topology: TOPOLOGY,
      settings: { provider: "openai", baseUrl: PRESETS.openrouter.baseUrl, model: PRESETS.openrouter.model },
    });
  });

  it("server sends only the provider and no key header", async () => {
    const { fetch, calls } = stubFetch(() => json({ issues: [], provider: "mock", model: "mock", durationMs: 1 }));
    await runFromBrowser(TOPOLOGY, settings({ provider: "server", baseUrl: "https://x.test", model: "m" }), { fetch });
    expect(headerOf(calls[0], "x-critic-key")).toBeNull();
    expect(JSON.parse(calls[0].init.body as string).settings).toEqual({ provider: "server" });
  });

  it("anthropic sends the model (when set) but never a base URL", async () => {
    const { fetch, calls } = stubFetch(() => json({ issues: [], provider: "anthropic", model: "m", durationMs: 1 }));
    await runFromBrowser(TOPOLOGY, settings({ provider: "anthropic", baseUrl: "https://x.test", model: " m ", apiKey: KEY }), { fetch });
    expect(JSON.parse(calls[0].init.body as string).settings).toEqual({ provider: "anthropic", model: "m" });
    expect(headerOf(calls[0], "x-critic-key")).toBe(KEY);
  });

  it("maps an error body to its CriticError code and never surfaces the upstream message", async () => {
    const { fetch } = stubFetch(() => json({ error: { code: "rate_limited", message: "upstream said " + KEY, retryAfterSec: 30 } }, 429));
    try {
      await runFromBrowser(TOPOLOGY, REMOTE, { fetch });
      throw new Error("expected rejection");
    } catch (e) {
      expect(e).toBeInstanceOf(CriticError);
      expect((e as CriticError).code).toBe("rate_limited");
      expect((e as CriticError).retryAfterSec).toBe(30);
      expect((e as CriticError).message).not.toContain(KEY);
    }
  });

  it("an unknown error code or a non-JSON error falls back on the status", async () => {
    expect(await code(runFromBrowser(TOPOLOGY, REMOTE, { fetch: stubFetch(() => json({ error: { code: "weird" } }, 429)).fetch }))).toBe(
      "rate_limited",
    );
    expect(await code(runFromBrowser(TOPOLOGY, REMOTE, { fetch: stubFetch(() => new Response("<html>", { status: 502 })).fetch }))).toBe(
      "network",
    );
  });

  it("a malformed 200 body → invalid_response", async () => {
    for (const body of [{ issues: "nope" }, { issues: [{ fingerprint: "x" }], provider: "mock", model: "mock", durationMs: 1 }]) {
      expect(await code(runFromBrowser(TOPOLOGY, REMOTE, { fetch: stubFetch(() => json(body)).fetch }))).toBe("invalid_response");
    }
  });

  it("a thrown fetch on the server path → network", async () => {
    const { fetch } = stubFetch(() => new TypeError("Failed to fetch"));
    expect(await code(runFromBrowser(TOPOLOGY, REMOTE, { fetch }))).toBe("network");
  });
});

describe("testFromBrowser", () => {
  it("rules is ok without fetching", async () => {
    const { fetch, calls } = stubFetch(() => new Error("must not fetch"));
    expect(await testFromBrowser(settings({ provider: "rules" }), { fetch })).toEqual({ provider: "rules", model: null });
    expect(calls).toHaveLength(0);
  });

  it("local openai pings {base}/models directly; a TypeError → cors_or_unreachable", async () => {
    const ok = stubFetch(() => json({ data: [] }));
    expect(await testFromBrowser(LOCAL, ok)).toEqual({ provider: "openai", model: "llama3.1" });
    expect(ok.calls.map((c) => c.url)).toEqual(["http://localhost:11434/v1/models"]);
    expect(await code(testFromBrowser(LOCAL, stubFetch(() => new TypeError("x"))))).toBe("cors_or_unreachable");
  });

  it("remote posts settings (no topology) to /api/critique/test with the key header", async () => {
    const { fetch, calls } = stubFetch(() => json({ ok: true, provider: "openai", model: "m" }));
    expect(await testFromBrowser(REMOTE, { fetch })).toEqual({ provider: "openai", model: "m" });
    expect(calls[0].url).toBe("/api/critique/test");
    expect(headerOf(calls[0], "x-critic-key")).toBe(KEY);
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toEqual({ settings: { provider: "openai", baseUrl: PRESETS.openrouter.baseUrl, model: PRESETS.openrouter.model } });
  });

  it("a 429 on the server default → rate_limited", async () => {
    const { fetch } = stubFetch(() => json({ error: { code: "rate_limited", message: "x" } }, 429));
    expect(await code(testFromBrowser(settings({ provider: "server" }), { fetch }))).toBe("rate_limited");
  });
});
