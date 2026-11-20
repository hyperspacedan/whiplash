import { describe, expect, it } from "vitest";
import * as lucide from "lucide-react";
import { CATALOG, getCatalogEntry } from "./catalog";
import { ROLES } from "./roles";

describe("catalog", () => {
  it("has unique kinds", () => {
    const kinds = CATALOG.map((c) => c.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
  });
  it("uses valid roles", () => {
    for (const c of CATALOG) expect(ROLES).toContain(c.role);
  });
  it("contains the core kinds with expected roles", () => {
    const expected = {
      apiGateway: "gateway",
      loadBalancer: "loadBalancer",
      microservice: "service",
      postgres: "database",
      redis: "cache",
      queue: "queue",
    } as const;
    for (const [kind, role] of Object.entries(expected)) {
      expect(getCatalogEntry(kind)?.role).toBe(role);
    }
  });
  it("has 20-26 entries", () => {
    expect(CATALOG.length).toBeGreaterThanOrEqual(20);
    expect(CATALOG.length).toBeLessThanOrEqual(26);
  });
  it("returns undefined for unknown kinds", () => {
    expect(getCatalogEntry("nope")).toBeUndefined();
  });
  it("has non-empty descriptions up to 140 chars", () => {
    for (const c of CATALOG) {
      expect(c.description.length).toBeGreaterThan(0);
      expect(c.description.length).toBeLessThanOrEqual(140);
    }
  });
  it("uses real lucide-react icons", () => {
    for (const c of CATALOG) expect(lucide, c.icon).toHaveProperty(c.icon);
  });
});
