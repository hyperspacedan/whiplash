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

  it("takes over a lock holding our own pid when this process does not hold the dir", () => {
    fs.writeFileSync(path.join(dir, "whiplash.lock"), String(process.pid));
    const lock = acquireDirLock(dir);
    lock.release();
  });

  it("respects a fresh empty lock file but takes over an old one", () => {
    const file = path.join(dir, "whiplash.lock");
    fs.writeFileSync(file, "");
    expect(() => acquireDirLock(dir)).toThrow(DirLockedError);
    const old = new Date(Date.now() - 10_000);
    fs.utimesSync(file, old, old);
    acquireDirLock(dir).release();
  });
});
