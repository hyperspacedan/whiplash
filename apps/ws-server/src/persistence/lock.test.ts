import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acquireDirLock, DirLockedError } from "./lock.js";

describe("acquireDirLock", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "whiplash-lock-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("refuses a second acquire in the same dir", () => {
    const lock = acquireDirLock(dir);
    expect(() => acquireDirLock(dir)).toThrow(DirLockedError);
    lock.release();
  });

  it("allows an acquire after release", () => {
    acquireDirLock(dir).release();
    const again = acquireDirLock(dir);
    again.release();
  });

  it("takes over a lock file holding a dead pid", () => {
    fs.writeFileSync(path.join(dir, "whiplash.lock"), "999999");
    const lock = acquireDirLock(dir);
    expect(fs.readFileSync(path.join(dir, "whiplash.lock"), "utf8")).toBe(
      String(process.pid),
    );
    lock.release();
  });
});
