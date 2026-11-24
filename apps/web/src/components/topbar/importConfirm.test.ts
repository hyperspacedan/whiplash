import { describe, expect, it } from "vitest";
import { importConfirmText } from "./importConfirm";

describe("importConfirmText", () => {
  it("is null when nobody else is here", () => {
    expect(importConfirmText(0)).toBeNull();
  });
  it("uses the singular for one other person", () => {
    expect(importConfirmText(1)).toBe("This replaces the board for everyone here (1 other person). Import anyway?");
  });
  it("uses the plural otherwise", () => {
    expect(importConfirmText(3)).toBe("This replaces the board for everyone here (3 other people). Import anyway?");
  });
});
