import { describe, expect, it } from "vitest";
import { redactError, redactSecrets } from "./redact.js";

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

  it("redacts the user and password of a key=value DSN", () => {
    const out = redactSecrets("password=hunter2 host=x", [
      "host=x user=bob password=hunter2",
    ]);
    expect(out).not.toContain("hunter2");
    expect(out).not.toContain("bob");
    const quoted = redactSecrets("auth failed for bob (hunter 2)", [
      "host=x user='bob' password='hunter 2'",
    ]);
    expect(quoted).not.toContain("hunter 2");
    expect(quoted).not.toContain("bob");
  });

  it("redacts a password given as a url query parameter", () => {
    const secret = "postgres://db.example.com/app?sslmode=require&password=qu3rypw";
    const out = redactSecrets("auth failed: qu3rypw", [secret]);
    expect(out).not.toContain("qu3rypw");
  });

  it("skips credential fragments shorter than 3 characters", () => {
    const out = redactSecrets("a bob at x", ["host=x user=a password=xy"]);
    expect(out).toBe("a bob at x");
    const url = redactSecrets("pw: ab", ["postgres://u:ab@host/db"]);
    expect(url).toBe("pw: ab");
  });

  it("ignores undefined and empty secrets", () => {
    expect(redactSecrets("nothing here", [undefined, ""])).toBe("nothing here");
  });
});

describe("redactError", () => {
  const url = "postgres://user:secretpw@host:5432/app";

  it("returns a new Error with the secrets redacted and no cause", () => {
    const original = new Error(`connect to ${url} failed (secretpw)`);
    const out = redactError(original, [url]);
    expect(out).not.toBe(original);
    expect(out.message).not.toContain("secretpw");
    expect(out.message).not.toContain("user:");
    expect(out.message).toContain("***");
    expect(out.cause).toBeUndefined();
  });

  it("handles a non-Error value", () => {
    expect(redactError(`bad ${url}`, [url]).message).toBe("bad ***");
  });
});
