import type http from "node:http";
import { describe, expect, it } from "vitest";
import {
  clientIp,
  isOriginAllowed,
  parseAllowedOrigins,
} from "./admission.js";

function req(
  headers: Record<string, string>,
  remoteAddress = "9.9.9.9",
): http.IncomingMessage {
  return { headers, socket: { remoteAddress } } as unknown as http.IncomingMessage;
}

describe("clientIp", () => {
  it("reads TRUSTED_IP_HEADER even on Render", () => {
    const r = req({ "x-test": "1.1.1.1", "true-client-ip": "2.2.2.2" });
    expect(clientIp(r, { TRUSTED_IP_HEADER: "x-test", RENDER: "true" })).toBe(
      "1.1.1.1",
    );
  });

  it("reads true-client-ip on Render and ignores a spoofed x-forwarded-for", () => {
    const r = req({
      "true-client-ip": "2.2.2.2",
      "x-forwarded-for": "6.6.6.6, 2.2.2.2",
    });
    expect(clientIp(r, { RENDER: "true" })).toBe("2.2.2.2");
  });

  it("otherwise uses the socket address", () => {
    const r = req({ "x-forwarded-for": "6.6.6.6", "true-client-ip": "2.2.2.2" });
    expect(clientIp(r, {})).toBe("9.9.9.9");
  });
});

describe("isOriginAllowed", () => {
  it("allows everything for a null list", () => {
    expect(isOriginAllowed("https://x.app", null)).toBe(true);
    expect(isOriginAllowed(undefined, null)).toBe(true);
  });

  it("matches the list exactly", () => {
    const list = ["https://a.app"];
    expect(isOriginAllowed("https://a.app", list)).toBe(true);
    expect(isOriginAllowed("https://b.app", list)).toBe(false);
    expect(isOriginAllowed(undefined, list)).toBe(false);
    expect(isOriginAllowed("https://a.app.evil", list)).toBe(false);
  });
});

describe("parseAllowedOrigins", () => {
  it("trims each entry", () => {
    expect(parseAllowedOrigins(" https://a.app , https://b.app ")).toEqual([
      "https://a.app",
      "https://b.app",
    ]);
  });

  it("is null when unset or empty", () => {
    expect(parseAllowedOrigins("")).toBeNull();
    expect(parseAllowedOrigins(undefined)).toBeNull();
  });
});
