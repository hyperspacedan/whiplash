import { describe, expect, it } from "vitest";
import { createTokenBucket } from "./tokenBucket.js";

describe("createTokenBucket", () => {
  it("allows the burst at once, then refills at the rate", () => {
    let t = 0;
    const bucket = createTokenBucket(10, 20, () => t);
    for (let i = 0; i < 20; i++) expect(bucket.take(1)).toBe(true);
    expect(bucket.take(1)).toBe(false);
    t = 100;
    expect(bucket.take(1)).toBe(true);
    expect(bucket.take(1)).toBe(false);
  });

  it("never allows more than the burst in one take", () => {
    let t = 0;
    const bucket = createTokenBucket(10, 20, () => t);
    expect(bucket.take(21)).toBe(false);
    t = 1_000_000;
    expect(bucket.take(21)).toBe(false);
    expect(bucket.take(20)).toBe(true);
  });

  it("does not spend tokens on a refused take", () => {
    const bucket = createTokenBucket(10, 20, () => 0);
    expect(bucket.take(15)).toBe(true);
    expect(bucket.take(6)).toBe(false);
    expect(bucket.take(5)).toBe(true);
  });
});
