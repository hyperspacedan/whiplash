import { describe, expect, it } from "vitest";
import { CriticError } from "./errors";
import { MAX_RESPONSE_BYTES, createOpenAiCompatClient, pingOpenAiCompat } from "./openaiCompat";
import type { CriticInput } from "./types";

const INPUT: CriticInput = {
  system: "SYS",
  user: "USER",
  view: { components: [], connections: [], notes: [], groups: [] } as unknown as CriticInput["view"],
};
const VALID = { issues: [] };
const INVALID = { issues: [{ category: "nope", severity: "high" }] };

type Call = { url: string; init: RequestInit & Record<string, unknown>; body: Record<string, unknown> | null };

function completion(content: unknown): Response {
  const text = typeof content === "string" ? content : JSON.stringify(content);
  return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: text } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

/** A stub fetch that records calls and answers from a queue (the last entry repeats). */
function stubFetch(queue: Array<Response | (() => Response) | Error>) {
  const calls: Call[] = [];
  const fetch = (async (url: string | URL, init?: RequestInit) => {
    const i = init as Call["init"];
    calls.push({ url: String(url), init: i, body: typeof i?.body === "string" ? JSON.parse(i.body) : null });
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next() : next.clone();
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const signal = () => new AbortController().signal;

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(CriticError);
    return (e as CriticError).code;
  }
  throw new Error("expected rejection");
}

describe("createOpenAiCompatClient", () => {
  it("sends json_schema response_format with the generated schema", async () => {
    const { fetch, calls } = stubFetch([completion(VALID)]);
    const client = createOpenAiCompatClient({ baseUrl: "https://api.example.com/v1/", model: "gpt-x", fetch });
    expect(client.provider).toBe("openai");
    expect(client.model).toBe("gpt-x");
    const out = await client.complete(INPUT, signal());
    expect(out).toEqual(VALID);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.example.com/v1/chat/completions");
    expect(calls[0].init.method).toBe("POST");
    const body = calls[0].body!;
    expect(body.model).toBe("gpt-x");
    expect(body.messages).toEqual([
      { role: "system", content: "SYS" },
      { role: "user", content: "USER" },
    ]);
    const rf = body.response_format as { type: string; json_schema: { name: string; strict: boolean; schema: Record<string, unknown> } };
    expect(rf.type).toBe("json_schema");
    expect(rf.json_schema.name).toBe("critique");
    expect(rf.json_schema.strict).toBe(true);
    expect(rf.json_schema.schema).not.toHaveProperty("$schema");
    expect(rf.json_schema.schema.type).toBe("object");
    expect(rf.json_schema.schema.properties).toHaveProperty("issues");
  });

  it("falls back to json_object once on 400", async () => {
    const { fetch, calls } = stubFetch([
      new Response('{"error":{"message":"response_format json_schema unsupported"}}', { status: 400 }),
      completion(VALID),
    ]);
    const client = createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch });
    await expect(client.complete(INPUT, signal())).resolves.toEqual(VALID);
    expect(calls).toHaveLength(2);
    expect(calls[1].body!.response_format).toEqual({ type: "json_object" });
  });

  it("falls back on 422 too, but only once (a second 400 is bad_request)", async () => {
    const { fetch, calls } = stubFetch([new Response("{}", { status: 422 }), new Response("{}", { status: 400 })]);
    const client = createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch });
    expect(await code(client.complete(INPUT, signal()))).toBe("bad_request");
    expect(calls).toHaveLength(2);
  });

  it("repairs twice then throws invalid_response", async () => {
    const { fetch, calls } = stubFetch([completion(INVALID)]);
    const client = createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch });
    expect(await code(client.complete(INPUT, signal()))).toBe("invalid_response");
    // The initial call plus 2 repair turns; no third repair is attempted.
    expect(calls).toHaveLength(3);
    const msgs = calls[2].body!.messages as Array<{ role: string; content: string }>;
    expect(msgs.map((m) => m.role)).toEqual(["system", "user", "assistant", "user", "assistant", "user"]);
    expect(msgs[2].content).toBe(JSON.stringify(INVALID));
    // The repair message names zod issue paths.
    expect(msgs[3].content).toContain("issues.0.category");
    expect(msgs[3].content.split("\n").filter((l) => l.startsWith("- ")).length).toBeLessThanOrEqual(3);
  });

  it("an unknown patch op passes the lenient parse with no repair turn", async () => {
    const answer = {
      issues: [
        {
          category: "security",
          severity: "high",
          title: "t",
          detail: "d",
          nodeIds: ["gw"],
          edgeIds: [],
          fix: [{ op: "deleteEverything" }],
          fixRationale: "r",
        },
      ],
    };
    const { fetch, calls } = stubFetch([completion(answer)]);
    const client = createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch });
    await expect(client.complete(INPUT, signal())).resolves.toEqual(answer);
    expect(calls).toHaveLength(1);
  });

  it("repairs non-JSON output and succeeds on the repair turn", async () => {
    const { fetch, calls } = stubFetch([completion("not json {"), completion(VALID)]);
    const client = createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch });
    await expect(client.complete(INPUT, signal())).resolves.toEqual(VALID);
    expect(calls).toHaveLength(2);
    const msgs = calls[1].body!.messages as Array<{ role: string; content: string }>;
    expect(msgs[3].content).toMatch(/not valid JSON/i);
  });

  it("maps 401 → unauthorized, 429 → rate_limited, TypeError → network", async () => {
    const mk = (r: Response | Error) =>
      createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch: stubFetch([r]).fetch });
    expect(await code(mk(new Response("", { status: 401 })).complete(INPUT, signal()))).toBe("unauthorized");
    expect(await code(mk(new Response("", { status: 403 })).complete(INPUT, signal()))).toBe("unauthorized");
    const rl = mk(new Response("", { status: 429, headers: { "retry-after": "17" } })).complete(INPUT, signal());
    await expect(rl).rejects.toMatchObject({ code: "rate_limited", retryAfterSec: 17 });
    expect(await code(mk(new TypeError("fetch failed")).complete(INPUT, signal()))).toBe("network");
    expect(await code(mk(new Response("", { status: 503 })).complete(INPUT, signal()))).toBe("network");
    expect(await code(mk(new DOMException("t", "TimeoutError")).complete(INPUT, signal()))).toBe("timed_out");
    expect(await code(mk(new DOMException("a", "AbortError")).complete(INPUT, signal()))).toBe("timed_out");
  });

  it("a 3xx response (redirect: 'manual') → blocked_url, in one call: never retried or followed", async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      const { fetch, calls } = stubFetch([
        new Response(null, { status, headers: { location: "https://169.254.169.254/latest/meta-data/" } }),
      ]);
      const client = createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch });
      expect(await code(client.complete(INPUT, signal()))).toBe("blocked_url");
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe("https://x.test/v1/chat/completions");
    }
    const ping = stubFetch([new Response(null, { status: 302, headers: { location: "https://elsewhere.test/" } })]);
    expect(await code(pingOpenAiCompat({ baseUrl: "https://x.test/v1", model: "m", fetch: ping.fetch }))).toBe("blocked_url");
    expect(ping.calls).toHaveLength(1);
  });

  it("surfaces a CriticError carried as a fetch TypeError's cause (the guarded lookup)", async () => {
    const err = new TypeError("fetch failed", { cause: new CriticError("blocked_url") });
    const client = createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch: stubFetch([err]).fetch });
    expect(await code(client.complete(INPUT, signal()))).toBe("blocked_url");
  });

  it("passes init (dispatcher/redirect) through", async () => {
    const dispatcher = { marker: true };
    const { fetch, calls } = stubFetch([completion(INVALID), completion(VALID)]);
    const init = { dispatcher, redirect: "error" } as unknown as RequestInit;
    const client = createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch, init });
    const s = signal();
    await client.complete(INPUT, s);
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.init.dispatcher).toBe(dispatcher);
      expect(c.init.redirect).toBe("error");
      expect(c.init.signal).toBe(s);
    }
  });

  it("stops reading an upstream body past 2 MiB → invalid_response, and cancels the stream", async () => {
    expect(MAX_RESPONSE_BYTES).toBe(2_097_152);
    const chunk = new Uint8Array(64 * 1024).fill(0x20);
    let pulls = 0;
    let cancelled = false;
    // Endless: without a cap the read never finishes.
    const endless = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls++;
            controller.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    const client = createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch: stubFetch([endless]).fetch });
    expect(await code(client.complete(INPUT, signal()))).toBe("invalid_response");
    expect(pulls * chunk.byteLength).toBeLessThanOrEqual(MAX_RESPONSE_BYTES + 2 * chunk.byteLength);
    expect(cancelled).toBe(true);
  });

  it("reads a body just under 2 MiB, split inside a multi-byte character", async () => {
    const answer = {
      issues: [
        { category: "latency", severity: "low", title: "café", detail: "d", nodeIds: [], edgeIds: [], fix: null, fixRationale: null },
      ],
    };
    const body = JSON.stringify({ choices: [{ message: { role: "assistant", content: JSON.stringify(answer) } }] });
    const bytes = new TextEncoder().encode(body + " ".repeat(MAX_RESPONSE_BYTES - 200 - body.length));
    expect(bytes.byteLength).toBeLessThanOrEqual(MAX_RESPONSE_BYTES);
    const split = new TextEncoder().encode(body.slice(0, body.indexOf("é"))).byteLength + 1; // inside é
    const res = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes.slice(0, split));
            controller.enqueue(bytes.slice(split));
            controller.close();
          },
        }),
        { status: 200 },
      );
    const { fetch, calls } = stubFetch([res]);
    const client = createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch });
    await expect(client.complete(INPUT, signal())).resolves.toEqual(answer);
    expect(calls).toHaveLength(1);
  });

  it("Authorization header only when apiKey set", async () => {
    const a = stubFetch([completion(VALID)]);
    await createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", fetch: a.fetch }).complete(INPUT, signal());
    expect(new Headers(a.calls[0].init.headers).has("authorization")).toBe(false);
    expect(new Headers(a.calls[0].init.headers).get("content-type")).toBe("application/json");

    const b = stubFetch([completion(VALID)]);
    await createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", apiKey: "sk-SECRET", fetch: b.fetch }).complete(
      INPUT,
      signal(),
    );
    expect(new Headers(b.calls[0].init.headers).get("authorization")).toBe("Bearer sk-SECRET");
  });

  it("never puts the API key in a thrown error", async () => {
    const key = "sk-LEAKCHECK-123";
    for (const r of [new Response(`bad key ${key}`, { status: 401 }), new TypeError(`boom ${key}`), completion(INVALID)]) {
      const client = createOpenAiCompatClient({ baseUrl: "https://x.test/v1", model: "m", apiKey: key, fetch: stubFetch([r]).fetch });
      try {
        await client.complete(INPUT, signal());
      } catch (e) {
        expect(String((e as Error).message)).not.toContain(key);
        expect(JSON.stringify(e)).not.toContain(key);
        expect((e as Error).cause).toBeUndefined();
      }
    }
  });
});

describe("pingOpenAiCompat", () => {
  it("sends GET {baseUrl}/models and maps failures", async () => {
    const ok = stubFetch([new Response('{"data":[]}', { status: 200 })]);
    const init = { redirect: "error" } as RequestInit;
    await pingOpenAiCompat({ baseUrl: "https://x.test/v1", model: "m", apiKey: "k", fetch: ok.fetch, init });
    expect(ok.calls[0].url).toBe("https://x.test/v1/models");
    expect(ok.calls[0].init.method).toBe("GET");
    expect(ok.calls[0].init.redirect).toBe("error");
    expect(new Headers(ok.calls[0].init.headers).get("authorization")).toBe("Bearer k");

    const bad = stubFetch([new Response("", { status: 401 })]);
    expect(await code(pingOpenAiCompat({ baseUrl: "https://x.test/v1", model: "m", fetch: bad.fetch }))).toBe("unauthorized");
  });
});
