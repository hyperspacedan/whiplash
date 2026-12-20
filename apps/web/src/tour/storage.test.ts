import { describe, expect, it } from "vitest";
import { hasSeenTour, markTourSeen } from "./storage";

function fakeStorage(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  } as unknown as Storage;
}

describe("tour storage", () => {
  it("is false with null storage", () => {
    expect(hasSeenTour(null)).toBe(false);
  });
  it("reads the done flag", () => {
    expect(hasSeenTour(fakeStorage({ "whiplash:tour": "done-v1" }))).toBe(true);
    expect(hasSeenTour(fakeStorage({ "whiplash:tour": "done-v0" }))).toBe(false);
  });
  it("marks seen", () => {
    const s = fakeStorage();
    markTourSeen(s);
    expect(hasSeenTour(s)).toBe(true);
    expect(s.getItem("whiplash:tour")).toBe("done-v1");
  });
  it("tolerates null and throwing storage", () => {
    const bad = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    } as unknown as Storage;
    expect(hasSeenTour(bad)).toBe(false);
    expect(() => markTourSeen(bad)).not.toThrow();
    expect(() => markTourSeen(null)).not.toThrow();
  });
});
