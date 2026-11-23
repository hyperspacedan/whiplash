import { describe, expect, it } from "vitest";
import { runRules } from "../domain/critique/rules";
import { gatewayToDb } from "../domain/critique/testing";
import { CriticError } from "./errors";
import { createMockClient } from "./mock";
import { runCritique } from "./runCritique";
import type { CriticClient } from "./types";

const clock = () => {
  let t = 1000;
  return () => (t += 7);
};

describe("runCritique", () => {
  it("rules-only returns findings with provider 'rules'", async () => {
    const t = gatewayToDb();
    const r = await runCritique(t, null, { now: clock() });
    expect(r.provider).toBe("rules");
    expect(r.model).toBeNull();
    expect(r.durationMs).toBe(7);
    expect(r.issues.map((c) => c.fingerprint)).toEqual(runRules(t).map((f) => f.fingerprint));
    expect(r.issues.every((c) => c.sources.length === 1 && c.sources[0] === "rule")).toBe(true);
    const spof = r.issues.find((c) => c.category === "spof")!;
    expect(spof.fix).toBeDefined();
    expect(spof.fixRationale).toBeDefined();
  });

  it("mock run merges unbounded_traffic sources to ['rule','ai'] (canonical order), AI text wins", async () => {
    const t = gatewayToDb();
    const r = await runCritique(t, createMockClient());
    expect(r.provider).toBe("mock");
    expect(r.model).toBe("mock");
    const ut = r.issues.filter((c) => c.category === "unbounded_traffic");
    expect(ut).toHaveLength(1);
    expect(ut[0].sources).toEqual(["rule", "ai"]);
    const rule = runRules(t).find((f) => f.category === "unbounded_traffic")!;
    expect(ut[0].title).not.toBe(rule.title);
    expect(ut[0].fix).toEqual([{ op: "insertBetween", edgeId: "e1", kind: "redis", label: "Cache" }]);
    // The rule-only SPOF stays, the AI-only observability issue is added.
    expect(r.issues.find((c) => c.category === "spof")?.sources).toEqual(["rule"]);
    expect(r.issues.find((c) => c.category === "observability")?.sources).toEqual(["ai"]);
  });

  it("client returning garbage → invalid_response", async () => {
    const t = gatewayToDb();
    for (const garbage of [null, "nope", { issues: "x" }, { issues: [{ title: 1 }] }]) {
      const client: CriticClient = { provider: "openai", model: "m", complete: async () => garbage };
      const err = await runCritique(t, client).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CriticError);
      expect((err as CriticError).code).toBe("invalid_response");
    }
  });

  it("an unknown patch op keeps the response: that issue loses its fix, the others are intact", async () => {
    const t = gatewayToDb();
    const client: CriticClient = {
      provider: "openai",
      model: "m",
      complete: async () => ({
        issues: [
          {
            category: "security",
            severity: "high",
            title: "Open gateway",
            detail: "d",
            nodeIds: ["gw"],
            edgeIds: [],
            fix: [{ op: "deleteEverything" }],
            fixRationale: "nuke it",
          },
          {
            category: "unbounded_traffic",
            severity: "high",
            title: "AI title",
            detail: "d",
            nodeIds: ["gw", "db"],
            edgeIds: ["e1"],
            fix: [{ op: "insertBetween", edgeId: "e1", kind: "redis", label: "Cache" }],
            fixRationale: "cache",
          },
        ],
      }),
    };
    const r = await runCritique(t, client);
    const sec = r.issues.find((c) => c.fingerprint === "security:gw")!;
    expect(sec.title).toBe("Open gateway");
    expect(sec.fix).toBeUndefined();
    expect(sec.fixRationale).toBeUndefined();
    const ut = r.issues.find((c) => c.category === "unbounded_traffic")!;
    expect(ut.sources).toEqual(["rule", "ai"]);
    expect(ut.title).toBe("AI title");
    expect(ut.fix).toEqual([{ op: "insertBetween", edgeId: "e1", kind: "redis", label: "Cache" }]);
    expect(r.issues.find((c) => c.category === "spof")?.sources).toEqual(["rule"]);
  });

  it("passes the prompt and view to the client, and maps unknown client errors without leaking them", async () => {
    const t = gatewayToDb();
    let seen: Parameters<CriticClient["complete"]>[0] | undefined;
    const ok: CriticClient = {
      provider: "anthropic",
      model: "m",
      complete: async (input) => {
        seen = input;
        return { issues: [] };
      },
    };
    await runCritique(t, ok);
    expect(seen?.view.components.map((c) => c.id)).toEqual(["gw", "db"]);
    expect(JSON.parse(seen!.user).ruleFindings).toHaveLength(runRules(t).length);
    expect(seen!.system.length).toBeGreaterThan(0);

    const passthrough: CriticClient = { ...ok, complete: async () => Promise.reject(new CriticError("rate_limited", 30)) };
    await expect(runCritique(t, passthrough)).rejects.toMatchObject({ code: "rate_limited", retryAfterSec: 30 });

    const leaky: CriticClient = { ...ok, complete: async () => Promise.reject(new Error("upstream said sk-secret")) };
    const err = (await runCritique(t, leaky).catch((e: unknown) => e)) as CriticError;
    expect(err).toBeInstanceOf(CriticError);
    expect(err.code).toBe("network");
    expect(err.message).not.toContain("sk-secret");
  });
});
