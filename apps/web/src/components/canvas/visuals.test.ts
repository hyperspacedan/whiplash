import { describe, expect, it } from "vitest";
import { CATALOG } from "../../domain/catalog";
import { ACCENTS, formatRps, getKindVisual, ICONS, visualAccent } from "./visuals";

describe("canvas visuals", () => {
  it("has an icon and accent for every catalog entry", () => {
    for (const entry of CATALOG) {
      expect(ICONS[entry.icon], entry.icon).toBeDefined();
      expect(ACCENTS[entry.accent], entry.accent).toBeDefined();
      expect(getKindVisual(entry.kind).icon).toBe(ICONS[entry.icon]);
    }
  });

  it("covers note and group, and falls back for unknown kinds", () => {
    expect(getKindVisual("note").name).toBe("Note");
    expect(getKindVisual("group").name).toBe("Group");
    expect(getKindVisual("nope").accent).toBe("zinc");
  });

  it("maps resolved visuals to an accent, neutral for drawings and deleted defs", () => {
    expect(visualAccent({ type: "icon", icon: "Database", accent: "sky" })).toBe("sky");
    expect(visualAccent({ type: "icon", icon: "Nope", accent: "nope" })).toBe("zinc");
    expect(visualAccent({ type: "drawing", shapes: [] })).toBe("zinc");
    expect(visualAccent({ type: "deleted" })).toBe("zinc");
  });

  it("formats rps compactly", () => {
    expect(formatRps(null)).toBe("—");
    expect(formatRps(950)).toBe("950");
    expect(formatRps(12500)).toBe("12.5K");
  });
});
