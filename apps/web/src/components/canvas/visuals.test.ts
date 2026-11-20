import { describe, expect, it } from "vitest";
import { CATALOG } from "../../domain/catalog";
import { ACCENTS, formatRps, getKindVisual, ICONS } from "./visuals";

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

  it("formats rps compactly", () => {
    expect(formatRps(null)).toBe("—");
    expect(formatRps(950)).toBe("950");
    expect(formatRps(12500)).toBe("12.5K");
  });
});
