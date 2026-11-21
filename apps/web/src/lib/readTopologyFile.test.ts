import { describe, expect, it } from "vitest";
import { MAX_IMPORT_BYTES, readTopologyFile } from "./readTopologyFile";

const valid = { version: 1, nodes: [], edges: [] };
const file = (body: string) => new File([body], "t.json", { type: "application/json" });

describe("readTopologyFile", () => {
  it("accepts a valid topology", async () => {
    const r = await readTopologyFile(file(JSON.stringify(valid)));
    expect(r).toEqual({ ok: true, topology: { ...valid, componentDefs: [] } });
  });

  it("rejects files over 5 MB before reading them", async () => {
    let read = false;
    const big = { size: MAX_IMPORT_BYTES + 1, text: async () => ((read = true), "") } as unknown as File;
    expect(await readTopologyFile(big)).toEqual({ ok: false, error: "Import failed — file is larger than 5 MB" });
    expect(read).toBe(false);
  });

  it("reports a read failure separately from bad JSON", async () => {
    const broken = {
      size: 10,
      text: async () => {
        throw new Error("boom");
      },
    } as unknown as File;
    expect(await readTopologyFile(broken)).toEqual({ ok: false, error: "Import failed — couldn't read the file" });
  });

  it("reports invalid JSON", async () => {
    expect(await readTopologyFile(file("{nope"))).toEqual({ ok: false, error: "Import failed — not valid JSON" });
  });

  it("reports schema errors with the path", async () => {
    const r = await readTopologyFile(file(JSON.stringify({ ...valid, version: 2 })));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/^Import failed — version: /);
  });
});
