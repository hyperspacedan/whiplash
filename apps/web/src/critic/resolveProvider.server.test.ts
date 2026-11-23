import { describe, expect, it, vi } from "vitest";
import { CriticError } from "./errors";
import {
  getServerDefault,
  resolveProvider,
  type CritiqueSettings,
  type ResolveDeps,
} from "./resolveProvider.server";
import type { CriticClient } from "./types";

type Env = Record<string, string | undefined>;

const KEY = "sk-user-key";
const GUARDED_FETCH = (() => Promise.reject(new Error("guarded"))) as unknown as typeof fetch;
const GUARDED_INIT = { redirect: "manual" } as RequestInit;
const PLAIN_FETCH = (() => Promise.reject(new Error("plain"))) as unknown as typeof fetch;

function fakeDeps() {
  const stub = (provider: CriticClient["provider"], model: string): CriticClient => ({
    provider,
    model,
    complete: async () => ({ issues: [] }),
  });
  const deps = {
    createMockClient: vi.fn((o: { delayMs?: number } = {}) => ({ ...stub("mock", "mock"), delayMs: o.delayMs })),
    createAnthropicClient: vi.fn((o: { apiKey: string; model?: string }) => stub("anthropic", o.model ?? "default")),
    createOpenAiCompatClient: vi.fn((o: { model: string }) => stub("openai", o.model)),
    pingAnthropic: vi.fn(async () => {}),
    pingOpenAiCompat: vi.fn(async () => {}),
    createGuardedFetchOptions: vi.fn(() => ({ fetch: GUARDED_FETCH, init: GUARDED_INIT })),
    fetch: PLAIN_FETCH,
  };
  return deps as typeof deps & ResolveDeps;
}

const ANTHROPIC_ENV: Env = { CRITIC_DEFAULT_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "server-anthropic" };
const OPENAI_ENV: Env = {
  CRITIC_DEFAULT_PROVIDER: "openai",
  OPENAI_API_KEY: "server-openai",
  OPENAI_BASE_URL: "http://internal-llm:8000/v1",
  CRITIC_DEFAULT_MODEL: "llama3.1",
};

describe("getServerDefault", () => {
  const cases: Array<[string, Env, ReturnType<typeof getServerDefault>]> = [
    ["empty env", {}, null],
    ["CRITIC_PROVIDER=mock", { CRITIC_PROVIDER: "mock" }, { provider: "mock", model: "mock" }],
    ["mock wins over a configured default", { ...ANTHROPIC_ENV, CRITIC_PROVIDER: "mock" }, { provider: "mock", model: "mock" }],
    ["anthropic with key, default model", ANTHROPIC_ENV, { provider: "anthropic", model: "claude-opus-5-5" }],
    [
      "anthropic with key and model",
      { ...ANTHROPIC_ENV, CRITIC_DEFAULT_MODEL: "claude-sonnet-5-5" },
      { provider: "anthropic", model: "claude-sonnet-5-5" },
    ],
    ["anthropic without key", { CRITIC_DEFAULT_PROVIDER: "anthropic" }, null],
    ["anthropic with an empty key", { CRITIC_DEFAULT_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "" }, null],
    ["openai fully configured", OPENAI_ENV, { provider: "openai", model: "llama3.1" }],
    ["openai without model", { ...OPENAI_ENV, CRITIC_DEFAULT_MODEL: "" }, null],
    ["openai without base url", { ...OPENAI_ENV, OPENAI_BASE_URL: undefined }, null],
    ["openai without key", { ...OPENAI_ENV, OPENAI_API_KEY: undefined }, null],
    ["rules", { CRITIC_DEFAULT_PROVIDER: "rules", ANTHROPIC_API_KEY: "k" }, null],
    ["unknown provider", { CRITIC_DEFAULT_PROVIDER: "gemini", ANTHROPIC_API_KEY: "k" }, null],
  ];
  it.each(cases)("%s", (_name, env, expected) => {
    expect(getServerDefault(env)).toEqual(expected);
  });
});

describe("resolveProvider", () => {
  type Row = {
    name: string;
    env: Env;
    settings: CritiqueSettings;
    key: string | null;
    provider: CriticClient["provider"] | null;
    model?: string;
    usesServerKey: boolean;
  };
  const rows: Row[] = [
    { name: "mock env, server", env: { CRITIC_PROVIDER: "mock" }, settings: { provider: "server" }, key: null, provider: "mock", usesServerKey: false },
    {
      name: "mock env overrides a user anthropic choice with a key",
      env: { CRITIC_PROVIDER: "mock" },
      settings: { provider: "anthropic", model: "claude-opus-5" },
      key: KEY,
      provider: "mock",
      usesServerKey: false,
    },
    {
      name: "mock env overrides a user openai choice (even a blocked URL)",
      env: { CRITIC_PROVIDER: "mock" },
      settings: { provider: "openai", baseUrl: "http://10.0.0.1", model: "m" },
      key: KEY,
      provider: "mock",
      usesServerKey: false,
    },
    {
      name: "user anthropic with key, default model",
      env: ANTHROPIC_ENV,
      settings: { provider: "anthropic" },
      key: KEY,
      provider: "anthropic",
      model: "default",
      usesServerKey: false,
    },
    {
      name: "user anthropic with key and model",
      env: {},
      settings: { provider: "anthropic", model: "claude-opus-5" },
      key: KEY,
      provider: "anthropic",
      model: "claude-opus-5",
      usesServerKey: false,
    },
    {
      name: "user openai with key",
      env: {},
      settings: { provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
      key: KEY,
      provider: "openai",
      model: "gpt-4.1-mini",
      usesServerKey: false,
    },
    {
      name: "user anthropic without key → server anthropic default",
      env: ANTHROPIC_ENV,
      settings: { provider: "anthropic" },
      key: null,
      provider: "anthropic",
      model: "claude-opus-5-5",
      usesServerKey: true,
    },
    { name: "server → anthropic default", env: ANTHROPIC_ENV, settings: { provider: "server" }, key: null, provider: "anthropic", model: "claude-opus-5-5", usesServerKey: true },
    { name: "server ignores a sent key", env: ANTHROPIC_ENV, settings: { provider: "server" }, key: KEY, provider: "anthropic", model: "claude-opus-5-5", usesServerKey: true },
    { name: "server → openai default", env: OPENAI_ENV, settings: { provider: "server" }, key: null, provider: "openai", model: "llama3.1", usesServerKey: true },
    { name: "server with nothing configured → rules", env: {}, settings: { provider: "server" }, key: null, provider: null, usesServerKey: false },
    { name: "user openai without key, nothing configured → rules", env: {}, settings: { provider: "openai", baseUrl: "https://x.example/v1", model: "m" }, key: null, provider: null, usesServerKey: false },
    { name: "rules default → rules", env: { CRITIC_DEFAULT_PROVIDER: "rules" }, settings: { provider: "server" }, key: null, provider: null, usesServerKey: false },
  ];

  it.each(rows)("$name", (row) => {
    const deps = fakeDeps();
    const r = resolveProvider(row.settings, row.key, row.env, deps);
    expect(r.usesServerKey).toBe(row.usesServerKey);
    if (row.provider === null) {
      expect(r.client).toBeNull();
      return;
    }
    expect(r.client?.provider).toBe(row.provider);
    if (row.model !== undefined) expect(r.client?.model).toBe(row.model);
  });

  it("passes the user key to the one client, and the server key for server defaults", () => {
    const deps = fakeDeps();
    resolveProvider({ provider: "anthropic", model: "m" }, KEY, ANTHROPIC_ENV, deps);
    expect(deps.createAnthropicClient).toHaveBeenLastCalledWith({ apiKey: KEY, model: "m" });
    resolveProvider({ provider: "server" }, KEY, ANTHROPIC_ENV, deps);
    expect(deps.createAnthropicClient).toHaveBeenLastCalledWith({ apiKey: "server-anthropic", model: "claude-opus-5-5" });
  });

  it("user openai goes through the URL guard and uses the guarded fetch", () => {
    const deps = fakeDeps();
    resolveProvider({ provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" }, KEY, {}, deps);
    expect(deps.createGuardedFetchOptions).toHaveBeenCalledTimes(1);
    expect(deps.createOpenAiCompatClient).toHaveBeenCalledWith({
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4.1-mini",
      apiKey: KEY,
      fetch: GUARDED_FETCH,
      init: GUARDED_INIT,
    });
  });

  it.each(["http://api.example.com/v1", "https://10.0.0.1/v1", "https://localhost/v1", "not a url"])(
    "user openai base %s → blocked_url",
    (baseUrl) => {
      const deps = fakeDeps();
      const err = (() => {
        try {
          resolveProvider({ provider: "openai", baseUrl, model: "m" }, KEY, {}, deps);
        } catch (e) {
          return e;
        }
      })();
      expect(err).toBeInstanceOf(CriticError);
      expect((err as CriticError).code).toBe("blocked_url");
      expect(deps.createOpenAiCompatClient).not.toHaveBeenCalled();
    },
  );

  it("user openai with a key but no base URL or model → bad_request", () => {
    const deps = fakeDeps();
    for (const settings of [
      { provider: "openai", model: "m" },
      { provider: "openai", baseUrl: "https://api.openai.com/v1" },
      { provider: "openai", baseUrl: "https://api.openai.com/v1", model: "  " },
    ] as CritiqueSettings[]) {
      const err = (() => {
        try {
          resolveProvider(settings, KEY, {}, deps);
        } catch (e) {
          return e;
        }
      })();
      expect((err as CriticError).code).toBe("bad_request");
    }
  });

  it("the trusted env OPENAI_BASE_URL skips the guard and uses the plain fetch", () => {
    const deps = fakeDeps();
    resolveProvider({ provider: "server" }, null, OPENAI_ENV, deps);
    expect(deps.createGuardedFetchOptions).not.toHaveBeenCalled();
    expect(deps.createOpenAiCompatClient).toHaveBeenCalledWith({
      baseUrl: "http://internal-llm:8000/v1",
      model: "llama3.1",
      apiKey: "server-openai",
      fetch: PLAIN_FETCH,
    });
  });

  it("CRITIC_MOCK_DELAY_MS feeds the mock delay (default 0, junk → 0)", () => {
    const cases: Array<[string | undefined, number]> = [
      [undefined, 0],
      ["250", 250],
      ["abc", 0],
      ["-5", 0],
    ];
    for (const [raw, delayMs] of cases) {
      const deps = fakeDeps();
      resolveProvider({ provider: "server" }, null, { CRITIC_PROVIDER: "mock", CRITIC_MOCK_DELAY_MS: raw }, deps);
      expect(deps.createMockClient).toHaveBeenCalledWith({ delayMs });
    }
  });
});
