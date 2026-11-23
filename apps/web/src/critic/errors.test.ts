import { describe, expect, it } from "vitest";
import { CRITIC_ERROR_MESSAGES, CriticError, toCriticError } from "./errors";

const LEAK = "sk-test-LEAKCHECK-123";

describe("toCriticError", () => {
  it("passes a CriticError through unchanged", () => {
    const e = new CriticError("rate_limited", 12);
    expect(toCriticError(e)).toBe(e);
  });

  it.each([
    ["a TimeoutError", Object.assign(new Error(LEAK), { name: "TimeoutError" }), "timed_out"],
    ["an AbortError", Object.assign(new Error(LEAK), { name: "AbortError" }), "timed_out"],
    ["a DOMException TimeoutError", new DOMException(LEAK, "TimeoutError"), "timed_out"],
    ["a raw Error", new Error(`upstream said ${LEAK}`), "network"],
    ["a 401-shaped object", { status: 401, message: LEAK }, "network"],
    ["a string", LEAK, "network"],
    ["null", null, "network"],
  ] as const)("%s → fixed copy, never the message", (_n, thrown, code) => {
    const err = toCriticError(thrown);
    expect(err).toBeInstanceOf(CriticError);
    expect(err.code).toBe(code);
    expect(err.message).toBe(CRITIC_ERROR_MESSAGES[code]);
    expect(err.message).not.toContain(LEAK);
  });
});
