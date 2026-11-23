import { describe, expect, it } from "vitest";
import {
  CRITIC_SETTINGS_KEY,
  PRESETS,
  isLocalBaseUrl,
  loadCriticSettings,
  saveCriticSettings,
  validateCriticSettings,
  type CriticSettings,
} from "./settings";

function memoryStorage(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init));
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

const SERVER = { provider: "mock", model: "mock" } as const;
const blank = { version: 1, baseUrl: "", model: "", apiKey: "" } as const;

describe("loadCriticSettings", () => {
  it("defaults to the server default when the server has one", () => {
    expect(loadCriticSettings(memoryStorage(), SERVER)).toEqual({ ...blank, provider: "server" });
  });

  it("defaults to rules only without a server default", () => {
    expect(loadCriticSettings(memoryStorage(), null)).toEqual({ ...blank, provider: "rules" });
  });

  it("defaults when storage is missing", () => {
    expect(loadCriticSettings(null, SERVER).provider).toBe("server");
  });

  it("invalid JSON → the default", () => {
    const s = memoryStorage({ [CRITIC_SETTINGS_KEY]: "{not json" });
    expect(loadCriticSettings(s, null)).toEqual({ ...blank, provider: "rules" });
  });

  it("a schema mismatch (wrong version, unknown provider) → the default", () => {
    const wrongVersion = { ...blank, version: 2, provider: "openai" };
    const unknown = { ...blank, provider: "gemini" };
    for (const v of [wrongVersion, unknown]) {
      const s = memoryStorage({ [CRITIC_SETTINGS_KEY]: JSON.stringify(v) });
      expect(loadCriticSettings(s, SERVER).provider).toBe("server");
    }
  });

  it("a stored `server` with no server default → rules", () => {
    const s = memoryStorage({ [CRITIC_SETTINGS_KEY]: JSON.stringify({ ...blank, provider: "server" }) });
    expect(loadCriticSettings(s, null)).toEqual({ ...blank, provider: "rules" });
  });

  it("storage that throws → the default", () => {
    const s = memoryStorage();
    s.getItem = () => {
      throw new Error("SecurityError");
    };
    expect(loadCriticSettings(s, null).provider).toBe("rules");
  });
});

describe("saveCriticSettings", () => {
  it("round trips", () => {
    const s = memoryStorage();
    const v: CriticSettings = {
      version: 1,
      provider: "openai",
      baseUrl: PRESETS.openrouter.baseUrl,
      model: PRESETS.openrouter.model,
      apiKey: "sk-test",
    };
    saveCriticSettings(s, v);
    expect(JSON.parse(s.getItem(CRITIC_SETTINGS_KEY)!)).toEqual(v);
    expect(loadCriticSettings(s, null)).toEqual(v);
  });

  it("swallows a storage that throws (quota, blocked) and a null storage", () => {
    const s = memoryStorage();
    s.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    const v: CriticSettings = { ...blank, provider: "rules" };
    expect(() => saveCriticSettings(s, v)).not.toThrow();
    expect(() => saveCriticSettings(null, v)).not.toThrow();
  });
});

describe("PRESETS", () => {
  it("has the design §4.6 suggestions", () => {
    expect(PRESETS).toEqual({
      openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
      openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4.1-mini" },
      ollama: { label: "Ollama", baseUrl: "http://localhost:11434/v1", model: "llama3.1" },
    });
  });
});

describe("validateCriticSettings", () => {
  const s = (over: Partial<CriticSettings>): CriticSettings => ({ ...blank, provider: "rules", ...over });
  it.each([
    [s({ provider: "rules" }), null],
    [s({ provider: "server" }), null],
    [s({ provider: "anthropic", apiKey: "k" }), null],
    [s({ provider: "anthropic" }), "Enter an API key."],
    [s({ provider: "openai", baseUrl: PRESETS.ollama.baseUrl, model: "llama3.1" }), null],
    [s({ provider: "openai", baseUrl: PRESETS.openai.baseUrl, model: "m", apiKey: "k" }), null],
    [s({ provider: "openai", baseUrl: PRESETS.openai.baseUrl, model: "m" }), "Enter an API key."],
    [s({ provider: "openai", baseUrl: "", model: "m", apiKey: "k" }), "Enter a base URL."],
    [s({ provider: "openai", baseUrl: "api.openai.com", model: "m", apiKey: "k" }), "The base URL must start with http:// or https://."],
    [s({ provider: "openai", baseUrl: PRESETS.openai.baseUrl, model: " ", apiKey: "k" }), "Enter a model."],
  ])("%o → %s", (v, expected) => {
    expect(validateCriticSettings(v)).toBe(expected);
  });
});

describe("isLocalBaseUrl", () => {
  it.each([
    ["http://localhost:11434/v1", true],
    ["https://localhost/v1", true],
    ["http://LOCALHOST:8080", true],
    ["http://127.0.0.1:11434/v1", true],
    ["https://127.0.0.1", true],
    ["http://[::1]:11434/v1", true],
    ["https://[::1]/v1", true],
    ["https://api.openai.com/v1", false],
    ["http://localhost.evil.com/v1", false],
    ["http://127.0.0.2:11434", false],
    ["http://10.0.0.5:11434", false],
    ["http://0.0.0.0:11434", false],
    ["ftp://localhost/v1", false],
    ["file:///localhost", false],
    ["localhost:11434", false],
    ["", false],
    ["not a url", false],
  ])("%s → %s", (url, expected) => {
    expect(isLocalBaseUrl(url)).toBe(expected);
  });
});
