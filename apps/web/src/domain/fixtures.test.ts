import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseTopology } from "./topology";

const dir = path.resolve(__dirname, "../../e2e/fixtures");
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));

describe("e2e fixtures", () => {
  it("has fixtures", () => expect(files.length).toBeGreaterThan(0));
  for (const f of files) {
    it(`${f} is ${f.startsWith("invalid-") ? "rejected" : "valid"}`, () => {
      const r = parseTopology(JSON.parse(readFileSync(path.join(dir, f), "utf8")));
      expect(r.ok).toBe(!f.startsWith("invalid-"));
    });
  }
});
