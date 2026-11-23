import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { CriticError } from "./errors";
import { anthropicClientOptions, createAnthropicClient, pingAnthropic } from "./anthropic.server";
import type { CriticInput } from "./types";

const INPUT: CriticInput = { system: "SYS", user: "USER", view: {} as CriticInput["view"] };
const VALID = { issues: [] };

type ParseCall = { params: Record<string, unknown>; options: { signal?: AbortSignal } | undefined };

function stubSdk(result: unknown | (() => unknown)) {
  const parseCalls: ParseCall[] = [];
  const retrieveCalls: unknown[][] = [];
  const sdk = {
    beta: {
      messages: {
        parse: async (params: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
          parseCalls.push({ params, options });
          if (typeof result === "function") return (result as () => unknown)();
          return result;
        },
      },
    },
    models: {
      retrieve: async (...args: unknown[]) => {
        retrieveCalls.push(args);
        if (typeof result === "function") return (result as () => unknown)();
        return { id: args[0] };
      },
    },
  } as unknown as Anthropic;
  return { sdk, parseCalls, retrieveCalls };
}

const msg = (over: Record<string, unknown> = {}) => ({ stop_reason: "end_turn", parsed_output: VALID, content: [], ...over });
const signal = () => new AbortController().signal;
const headers = () => new Headers();

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(CriticError);
    return (e as CriticError).code;
  }
  throw new Error("expected rejection");
}

describe("createAnthropicClient", () => {
  it("uses betaZodOutputFormat, effort medium, max_tokens 16000, model default claude-opus-5-5", async () => {
    const { sdk, parseCalls } = stubSdk(msg());
    const client = createAnthropicClient({ apiKey: "k", sdk });
    expect(client.provider).toBe("anthropic");
    expect(client.model).toBe("claude-opus-5-5");
    const s = signal();
    await expect(client.complete(INPUT, s)).resolves.toEqual(VALID);
    const { params, options } = parseCalls[0];
    expect(params.model).toBe("claude-opus-5-5");
    expect(params.max_tokens).toBe(16000);
    expect(params.system).toBe("SYS");
    expect(params.messages).toEqual([{ role: "user", content: "USER" }]);
    const oc = params.output_config as { effort: string; format: { type: string; schema: unknown; parse: unknown } };
    expect(oc.effort).toBe("medium");
    expect(oc.format.type).toBe("json_schema");
    expect(typeof oc.format.parse).toBe("function"); // the auto-parseable zod helper
    expect(oc.format.schema).toBeTypeOf("object");
    // Opus 5.5 rejects disabled thinking and sampling params: none are sent.
    for (const k of ["thinking", "temperature", "top_p", "top_k"]) expect(params).not.toHaveProperty(k);
    expect(options?.signal).toBe(s);
  });

  it("adds fallbacks 'default' + beta for claude-opus-5-5, not for claude-haiku-5-5", async () => {
    const a = stubSdk(msg());
    await createAnthropicClient({ apiKey: "k", model: "claude-opus-5-5", sdk: a.sdk }).complete(INPUT, signal());
    expect(a.parseCalls[0].params.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(a.parseCalls[0].params.fallbacks).toBe("default");

    for (const m of ["claude-opus-5", "claude-fable-5-1", "claude-fable-5-2", "claude-sonnet-5-5"]) {
      const x = stubSdk(msg());
      await createAnthropicClient({ apiKey: "k", model: m, sdk: x.sdk }).complete(INPUT, signal());
      expect(x.parseCalls[0].params.fallbacks).toBe("default");
    }

    const b = stubSdk(msg());
    await createAnthropicClient({ apiKey: "k", model: "claude-haiku-5-5", sdk: b.sdk }).complete(INPUT, signal());
    expect(b.parseCalls[0].params).not.toHaveProperty("betas");
    expect(b.parseCalls[0].params).not.toHaveProperty("fallbacks");
    expect(b.parseCalls[0].params.model).toBe("claude-haiku-5-5");
  });

  it("refusal → model_declined", async () => {
    const { sdk } = stubSdk(msg({ stop_reason: "refusal", parsed_output: null }));
    expect(await code(createAnthropicClient({ apiKey: "k", sdk }).complete(INPUT, signal()))).toBe("model_declined");
  });

  it("max_tokens or a null parsed_output → invalid_response", async () => {
    const a = stubSdk(msg({ stop_reason: "max_tokens" }));
    expect(await code(createAnthropicClient({ apiKey: "k", sdk: a.sdk }).complete(INPUT, signal()))).toBe("invalid_response");
    const b = stubSdk(msg({ parsed_output: null }));
    expect(await code(createAnthropicClient({ apiKey: "k", sdk: b.sdk }).complete(INPUT, signal()))).toBe("invalid_response");
    // The SDK's own structured-output parse failure is a plain AnthropicError.
    const c = stubSdk(() => {
      throw new Anthropic.AnthropicError("Failed to parse structured output");
    });
    expect(await code(createAnthropicClient({ apiKey: "k", sdk: c.sdk }).complete(INPUT, signal()))).toBe("invalid_response");
  });

  it("AuthenticationError → unauthorized", async () => {
    const { sdk } = stubSdk(() => {
      throw new Anthropic.AuthenticationError(401, { type: "error" }, "invalid x-api-key sk-ant-SECRET", headers());
    });
    const p = createAnthropicClient({ apiKey: "sk-ant-SECRET", sdk }).complete(INPUT, signal());
    await expect(p).rejects.toSatisfy((e: unknown) => {
      const err = e as CriticError;
      return err instanceof CriticError && err.code === "unauthorized" && !err.message.includes("sk-ant-SECRET") && err.cause === undefined;
    });
  });

  it("maps the other typed SDK errors, most specific first", async () => {
    const rows: Array<[() => Error, string]> = [
      [() => new Anthropic.PermissionDeniedError(403, undefined, "m", headers()), "unauthorized"],
      [() => new Anthropic.RateLimitError(429, undefined, "m", new Headers({ "retry-after": "12" })), "rate_limited"],
      [() => new Anthropic.APIConnectionTimeoutError(), "timed_out"],
      [() => new Anthropic.APIUserAbortError(), "timed_out"],
      [() => new Anthropic.APIConnectionError({ message: "down" }), "network"],
      [() => new Anthropic.BadRequestError(400, undefined, "m", headers()), "bad_request"],
      [() => new Anthropic.NotFoundError(404, undefined, "m", headers()), "bad_request"],
      [() => new Anthropic.InternalServerError(500, undefined, "m", headers()), "network"],
      [() => new Anthropic.APIError(418, undefined, "m", headers()), "network"],
      [() => new Error("random"), "network"],
    ];
    for (const [mk, expected] of rows) {
      const { sdk } = stubSdk(() => {
        throw mk();
      });
      expect(await code(createAnthropicClient({ apiKey: "k", sdk }).complete(INPUT, signal()))).toBe(expected);
    }
    const { sdk } = stubSdk(() => {
      throw new Anthropic.RateLimitError(429, undefined, "m", new Headers({ "retry-after": "12" }));
    });
    await expect(createAnthropicClient({ apiKey: "k", sdk }).complete(INPUT, signal())).rejects.toMatchObject({
      code: "rate_limited",
      retryAfterSec: 12,
    });
  });
});

describe("anthropicClientOptions", () => {
  it("passes the key, timeout and retries, with SDK logging off whatever ANTHROPIC_LOG says", () => {
    const opts = anthropicClientOptions("sk-ant-k");
    expect(opts).toEqual({ apiKey: "sk-ant-k", timeout: 90_000, maxRetries: 1, logLevel: "off" });
    const before = process.env.ANTHROPIC_LOG;
    process.env.ANTHROPIC_LOG = "debug";
    try {
      const client = new Anthropic(opts);
      expect(client.logLevel).toBe("off");
      expect(client.timeout).toBe(90_000);
      expect(client.maxRetries).toBe(1);
    } finally {
      if (before === undefined) delete process.env.ANTHROPIC_LOG;
      else process.env.ANTHROPIC_LOG = before;
    }
  });
});

describe("pingAnthropic", () => {
  it("calls models.retrieve(model) and maps errors", async () => {
    const ok = stubSdk(undefined);
    await pingAnthropic({ apiKey: "k", model: "claude-opus-5-5", sdk: ok.sdk });
    expect(ok.retrieveCalls[0][0]).toBe("claude-opus-5-5");

    const bad = stubSdk(() => {
      throw new Anthropic.AuthenticationError(401, undefined, "m", headers());
    });
    expect(await code(pingAnthropic({ apiKey: "k", model: "claude-opus-5-5", sdk: bad.sdk }))).toBe("unauthorized");
  });
});
