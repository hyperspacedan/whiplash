import { describe, expect, it } from "vitest";
import { fingerprint } from "./fingerprint";

describe("fingerprint", () => {
  it("is stable regardless of node order and duplicates", () => {
    expect(fingerprint("spof", ["b", "a", "b"])).toBe("spof:a,b");
    expect(fingerprint("spof", ["a", "b"])).toBe(fingerprint("spof", ["b", "a"]));
  });
});
