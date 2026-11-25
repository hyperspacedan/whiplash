import { describe, expect, it } from "vitest";
import { describeDbError } from "./dbError.js";

describe("describeDbError", () => {
  it("includes the code of a wrapped cause", () => {
    const err = new Error("Failed query", {
      cause: Object.assign(new Error(""), { code: "ECONNREFUSED" }),
    });
    const out = describeDbError(err);
    expect(out).toContain("Failed query");
    expect(out).toContain("ECONNREFUSED");
  });

  it("puts the deepest cause first with causeFirst", () => {
    const err = new Error("Failed query: insert into boards ...", {
      cause: new Error("connection terminated", {
        cause: Object.assign(new Error("read failed"), { code: "ECONNRESET" }),
      }),
    });
    expect(describeDbError(err, { causeFirst: true })).toBe(
      "read failed [ECONNRESET]: connection terminated: Failed query: insert into boards ...",
    );
  });

  it("includes every message of an AggregateError", () => {
    const out = describeDbError(
      new AggregateError([new Error("first down"), new Error("second down")]),
    );
    expect(out).toContain("first down");
    expect(out).toContain("second down");
  });

  it("gives a plain Error's message", () => {
    expect(describeDbError(new Error("password authentication failed"))).toBe(
      "password authentication failed",
    );
  });

  it("handles a non-Error value", () => {
    expect(describeDbError("boom")).toBe("boom");
    expect(describeDbError(undefined)).toBe("unknown error");
  });
});
