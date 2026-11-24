import { describe, expect, it } from "vitest";
import { redactSecrets } from "./redact.js";

describe("redactSecrets", () => {
  const url = "postgres://alice:s3cretpw@db.example.com:5432/app";

  it("replaces the full url, the password and the userinfo", () => {
    const text = `failed ${url}; pw=s3cretpw; auth alice:s3cretpw@db.example.com`;
    const out = redactSecrets(text, [url, "s3cretpw", "alice:s3cretpw@"]);
    expect(out).not.toContain("s3cretpw");
    expect(out).not.toContain("alice:");
    expect(out).toContain("***");
  });

  it("derives password and userinfo from a url secret", () => {
    const out = redactSecrets("bad login alice:s3cretpw@host / s3cretpw", [url]);
    expect(out).not.toContain("s3cretpw");
  });

  it("ignores undefined and empty secrets", () => {
    expect(redactSecrets("nothing here", [undefined, ""])).toBe("nothing here");
  });
});
