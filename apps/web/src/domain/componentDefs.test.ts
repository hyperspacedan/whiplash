import { describe, expect, it } from "vitest";
import { ComponentDefSchema, customKind, parseCustomKind } from "./componentDefs";

const def = (over: Record<string, unknown> = {}) => ({ id: "d1", name: "Vitess", drawing: [], ...over });

describe("ComponentDefSchema", () => {
  it("trims the name", () => {
    const r = ComponentDefSchema.parse(def({ name: "  Vitess  " }));
    expect(r.name).toBe("Vitess");
  });
  it("rejects empty and over-long names", () => {
    expect(ComponentDefSchema.safeParse(def({ name: "" })).success).toBe(false);
    expect(ComponentDefSchema.safeParse(def({ name: "a".repeat(61) })).success).toBe(false);
  });
  it("defaults actsLike and description", () => {
    const r = ComponentDefSchema.parse(def());
    expect(r.actsLike).toBe("other");
    expect(r.description).toBe("");
  });
});

describe("custom kinds", () => {
  it("round-trips", () => {
    expect(customKind("d1")).toBe("custom:d1");
    expect(parseCustomKind("custom:d1")).toBe("d1");
    expect(parseCustomKind("postgres")).toBeNull();
  });
});
