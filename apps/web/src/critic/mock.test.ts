import { describe, expect, it } from "vitest";
import { AiCritiqueSchema, guardAiCritique } from "../domain/critique/aiSchema";
import { toAiView } from "../domain/critique/aiView";
import { runRules } from "../domain/critique/rules";
import { gatewayToDb, topo } from "../domain/critique/testing";
import type { Topology } from "../domain/topology";
import { createMockClient } from "./mock";

async function mockIssues(t: Topology) {
  const raw = await createMockClient().complete({ system: "", user: "", view: toAiView(t) }, new AbortController().signal);
  return guardAiCritique(AiCritiqueSchema.parse(raw), t);
}

describe("mock client", () => {
  it("mock returns unbounded_traffic with the rule's fingerprint and an observability issue on the gateway; empty board → no issues", async () => {
    const t = gatewayToDb();
    const rule = runRules(t).find((f) => f.category === "unbounded_traffic")!;
    const issues = await mockIssues(t);

    const ut = issues.find((c) => c.category === "unbounded_traffic")!;
    expect(ut.fingerprint).toBe(rule.fingerprint);
    expect(ut.edgeIds).toEqual(["e1"]);
    expect(ut.fix).toEqual([{ op: "insertBetween", edgeId: "e1", kind: "redis", label: "Cache" }]);
    expect(ut.fixRationale).toBeTruthy();

    const obs = issues.filter((c) => c.category === "observability");
    expect(obs).toHaveLength(1);
    expect(obs[0].nodeIds).toEqual(["gw"]);
    expect(obs[0].fix).toBeUndefined();
    expect(issues).toHaveLength(2);

    expect(await mockIssues(topo({ nodes: [] }))).toEqual([]);
  });

  it("is deterministic and honours delayMs and abort", async () => {
    const view = toAiView(gatewayToDb());
    const a = await createMockClient().complete({ system: "", user: "", view }, new AbortController().signal);
    const b = await createMockClient().complete({ system: "", user: "", view }, new AbortController().signal);
    expect(a).toEqual(b);

    const ctl = new AbortController();
    const p = createMockClient({ delayMs: 10_000 }).complete({ system: "", user: "", view }, ctl.signal);
    ctl.abort(new DOMException("t", "TimeoutError"));
    await expect(p).rejects.toMatchObject({ name: "TimeoutError" });
  });
});
