import { describe, expect, it } from "vitest";
import { cooldownMs, shouldReconnect } from "./reconnect";

describe("shouldReconnect", () => {
  it.each([1000, 1001, 1005, 1006, 1011, 1012, 4000, 4399, 4500])("retries after close %i", (code) => {
    expect(shouldReconnect(code)).toBe(true);
  });

  // 4400-4499: permanent server rejections (invalid room). 1009: the doc is over the
  // server's 5 MiB maxPayload, so every resync is rejected the same way. 1003: unsupported data.
  it.each([4400, 4404, 4499, 4403, 4429, 4430, 4503, 1009, 1003])("stops after close %i", (code) => {
    expect(shouldReconnect(code)).toBe(false);
  });
});

describe("cooldownMs", () => {
  it.each([4429, 4503])("cools down 10 s after %i", (code) => {
    expect(cooldownMs(code)).toBe(10_000);
  });
  it.each([4403, 4430, 4413, 1006, 1013])("has no cool-down for %i", (code) => {
    expect(cooldownMs(code)).toBeNull();
  });
});
