import { describe, expect, it } from "vitest";
import { CRITIC_ERROR_MESSAGES, CriticError, ORIGIN_PLACEHOLDER } from "./errors";
import { criticErrorText } from "./errorText";

describe("criticErrorText", () => {
  it("uses the fixed copy for the code, with the origin filled in", () => {
    const text = criticErrorText(new CriticError("cors_or_unreachable"), "https://whiplash.test");
    expect(text).toBe(CRITIC_ERROR_MESSAGES.cors_or_unreachable.replace(ORIGIN_PLACEHOLDER, "https://whiplash.test"));
    expect(text).toContain("OLLAMA_ORIGINS=https://whiplash.test ollama serve");
  });

  it("shows the rate-limited copy for a 429", () => {
    expect(criticErrorText(new CriticError("rate_limited", 30), "o")).toBe(CRITIC_ERROR_MESSAGES.rate_limited);
  });

  it("never shows an upstream message", () => {
    expect(criticErrorText(new Error("upstream body: sk-LEAK"), "o")).toBe(CRITIC_ERROR_MESSAGES.network);
    const timeout = Object.assign(new Error("sk-LEAK"), { name: "TimeoutError" });
    expect(criticErrorText(timeout, "o")).toBe(CRITIC_ERROR_MESSAGES.timed_out);
  });
});
