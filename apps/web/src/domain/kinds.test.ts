import { describe, expect, it } from "vitest";
import type { ComponentDef } from "./componentDefs";
import { resolveKind } from "./kinds";

const defs = new Map<string, ComponentDef>([
  ["d1", { id: "d1", name: "Vitess", description: "Sharded MySQL", actsLike: "database", drawing: [] }],
]);

describe("resolveKind", () => {
  it("resolves catalog kinds with an icon visual", () => {
    const r = resolveKind("postgres", new Map());
    expect(r?.name).toBe("PostgreSQL");
    expect(r?.role).toBe("database");
    expect(r?.visual.type).toBe("icon");
  });
  it("gives notes and groups a null role", () => {
    expect(resolveKind("note", new Map())?.role).toBeNull();
    expect(resolveKind("group", new Map())?.role).toBeNull();
  });
  it("resolves custom kinds from defs", () => {
    const r = resolveKind("custom:d1", defs);
    expect(r).toMatchObject({ name: "Vitess", role: "database", description: "Sharded MySQL" });
    expect(r?.visual.type).toBe("drawing");
  });
  it("returns undefined for an unknown custom id", () => {
    expect(resolveKind("custom:nope", defs)).toBeUndefined();
  });
  it("resolves customDeleted", () => {
    const r = resolveKind("customDeleted", new Map());
    expect(r?.name).toBe("Custom (deleted)");
    expect(r?.role).toBe("other");
    expect(r?.visual.type).toBe("deleted");
  });
  it("returns undefined for unknown kinds", () => {
    expect(resolveKind("bogus", new Map())).toBeUndefined();
  });
});
