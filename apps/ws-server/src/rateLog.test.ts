import { describe, expect, it } from "vitest";
import { createRateLimitedLog } from "./rateLog.js";

describe("createRateLimitedLog", () => {
  it("emits one line per interval and counts the rest", () => {
    let t = 0;
    const lines: string[] = [];
    const log = createRateLimitedLog((line) => lines.push(line), 1000, () => t);
    for (let i = 0; i < 5; i++) log(`line ${i}`);
    expect(lines).toEqual(["line 0"]);
    t = 1001;
    log("line 5");
    expect(lines).toEqual([
      "line 0",
      "ws-server: suppressed 4 log lines",
      "line 5",
    ]);
  });

  it("adds no count line when nothing was suppressed", () => {
    let t = 0;
    const lines: string[] = [];
    const log = createRateLimitedLog((line) => lines.push(line), 1000, () => t);
    log("a");
    t = 2000;
    log("b");
    expect(lines).toEqual(["a", "b"]);
  });
});
