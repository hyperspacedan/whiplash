import type http from "node:http";
import { describe, expect, it } from "vitest";
import {
  clientIp,
  ipBucket,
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
  it("normalises entries to the form browsers send in Origin", () => {
    expect(
      parseAllowedOrigins(
        'https://whiplash-one.vercel.app/, "https://B.example.com", https://c.app/board/x',
      ),
    ).toEqual(["https://whiplash-one.vercel.app", "https://b.example.com", "https://c.app"]);
  });

  it("drops entries that aren't http(s) origins, keeping the rest", () => {
    expect(parseAllowedOrigins("whiplash-one.vercel.app, https://ok.app")).toEqual(["https://ok.app"]);
    // Set but unusable denies every site rather than allowing all.
    expect(parseAllowedOrigins("not a url")).toEqual([]);
  });
});

describe("ipBucket", () => {
  it("leaves IPv4, IPv4-mapped and non-address keys unchanged", () => {
    expect(ipBucket("203.0.113.7")).toBe("203.0.113.7");
    expect(ipBucket("::ffff:203.0.113.7")).toBe("::ffff:203.0.113.7");
    expect(ipBucket("unknown")).toBe("unknown");
  });

  it("groups IPv6 addresses by /64", () => {
    const bucket = "2001:db8:1:2::/64";
    expect(ipBucket("2001:db8:1:2::1")).toBe(bucket);
    expect(ipBucket("2001:db8:1:2:ffff:ffff:ffff:ffff")).toBe(bucket);
    expect(ipBucket("2001:0DB8:0001:0002:aaaa::9")).toBe(bucket);
    expect(ipBucket("2001:db8:1:3::1")).toBe("2001:db8:1:3::/64");
  });

  it("handles a leading ::, an embedded IPv4 tail and a zone id", () => {
    expect(ipBucket("::1")).toBe("0:0:0:0::/64");
    expect(ipBucket("64:ff9b::198.51.100.1")).toBe("64:ff9b:0:0::/64");
    expect(ipBucket("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  });
});
