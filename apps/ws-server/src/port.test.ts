import { describe, expect, it } from "vitest";
import { DEFAULT_PORT, parsePort } from "./port.js";

describe("parsePort", () => {
  it("defaults when unset or blank", () => {
    expect(DEFAULT_PORT).toBe(1234);
    expect(parsePort(undefined)).toBe(1234);
    expect(parsePort("")).toBe(1234);
    expect(parsePort("   ")).toBe(1234);
  });

  it("parses a valid port, including 0 (any free port) and surrounding spaces", () => {
    expect(parsePort("1334")).toBe(1334);
    expect(parsePort(" 8080 ")).toBe(8080);
    expect(parsePort("0")).toBe(0);
    expect(parsePort("65535")).toBe(65535);
  });

  it.each(["abc", "-1", "65536", "12.5", "1e3", "0x10"])("rejects %j", (raw) => {
    expect(parsePort(raw)).toBeNull();
  });
});
