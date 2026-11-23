import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getServerDefault } from "./serverDefault.server";

type Env = Record<string, string | undefined>;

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

describe("serverDefault.server module", () => {
  it("stays light: the page imports it, so it must not pull the provider SDKs or undici", () => {
    const src = readFileSync(new URL("./serverDefault.server.ts", import.meta.url), "utf8");
    const imports = [...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    expect(imports.every((i) => i === "server-only" || i === "./types")).toBe(true);
  });
});
