import { describe, expect, it } from "vitest";
import { toAiView } from "./aiView";
import { CATEGORIES } from "./categories";
import { buildPrompt } from "./prompt";
import { runRules } from "./rules";
import { gatewayToDb } from "./testing";

describe("buildPrompt", () => {
  it("sends the view and the rule findings' identity fields only; the system prompt states the reviewer rules", () => {
    const t = gatewayToDb();
    const view = toAiView(t);
    const findings = runRules(t);
    const { system, user } = buildPrompt(view, findings);

    const body = JSON.parse(user);
    expect(body.board).toEqual(view);
    expect(body.ruleFindings).toHaveLength(findings.length);
    for (const f of body.ruleFindings) {
      expect(Object.keys(f).sort()).toEqual(["category", "edgeIds", "fingerprint", "nodeIds", "severity", "title"]);
    }

    expect(system).toMatch(/ground truth/);
    expect(system).toMatch(/primary reviewer/);
    for (const c of CATEGORIES) expect(system).toContain(c);
    for (const op of ["addNode", "addEdge", "removeEdge", "updateNodeData", "insertBetween"]) expect(system).toContain(op);
    expect(system).toContain('"issues"');
  });
});
