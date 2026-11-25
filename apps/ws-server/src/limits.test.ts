import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, readLimits } from "./limits.js";

describe("readLimits", () => {
  it("returns the defaults for an empty environment", () => {
    const warnings: string[] = [];
    expect(readLimits({}, (l) => warnings.push(l))).toEqual(DEFAULT_LIMITS);
    expect(warnings).toEqual([]);
  });

  it("caps the rooms one IP may hold at 25 by default, overridable by WS_MAX_ROOMS_PER_IP", () => {
    expect(DEFAULT_LIMITS.maxRoomsPerIp).toBe(25);
    expect(readLimits({ WS_MAX_ROOMS_PER_IP: "3" }, () => {}).maxRoomsPerIp).toBe(3);
  });

  it("applies a valid override", () => {
    expect(readLimits({ WS_MSG_RATE: "200" }, () => {}).msgRate).toBe(200);
  });

  it.each(["abc", "0"])("falls back to the default and warns for %j", (raw) => {
    const warnings: string[] = [];
    const limits = readLimits({ WS_MSG_RATE: raw }, (l) => warnings.push(l));
    expect(limits.msgRate).toBe(DEFAULT_LIMITS.msgRate);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("WS_MSG_RATE");
  });
});
