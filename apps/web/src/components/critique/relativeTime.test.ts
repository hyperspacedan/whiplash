import { describe, expect, it } from "vitest";
import { formatRelative } from "./relativeTime";

const now = 1_800_000_000_000;

describe("formatRelative", () => {
  it("formats recent, minutes, hours and days", () => {
    expect(formatRelative(now - 5_000, now)).toBe("just now");
    expect(formatRelative(now + 5_000, now)).toBe("just now"); // a peer's clock ahead of ours
    expect(formatRelative(now - 2 * 60_000, now)).toBe("2 min ago");
    expect(formatRelative(now - 3 * 3_600_000, now)).toBe("3 h ago");
    expect(formatRelative(now - 2 * 86_400_000, now)).toBe("2 d ago");
  });
});
