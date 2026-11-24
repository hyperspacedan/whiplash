import fs from "node:fs";
import path from "node:path";

export class DirLockedError extends Error {
  constructor(dir: string, pid: number) {
    super(`data directory ${dir} is in use by pid ${pid}`);
    this.name = "DirLockedError";
  }
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

// Directories this process currently holds; lets us tell a reused pid from ourselves.
const held = new Set<string>();
const EMPTY_LOCK_GRACE_MS = 2000;

/** Single-process guard for a PGlite data dir. Throws DirLockedError if a live pid holds it. */
export function acquireDirLock(dir: string): { release(): void } {
  const resolved = path.resolve(dir);
  const file = path.join(dir, "whiplash.lock");
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, "wx");
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      held.add(resolved);
      return {
        release() {
          held.delete(resolved);
          try {
            fs.rmSync(file, { force: true });
          } catch {
            // best effort
          }
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      let pid: number;
      let ageMs: number;
      try {
        pid = Number.parseInt(fs.readFileSync(file, "utf8").trim(), 10);
        ageMs = Date.now() - fs.statSync(file).mtimeMs;
      } catch {
        continue; // vanished between EEXIST and read: retry
      }
      // Unparseable content may be a holder between create and write; only stale once old.
      if (Number.isNaN(pid) && ageMs < EMPTY_LOCK_GRACE_MS) {
        throw new DirLockedError(dir, -1);
      }
      // Our own pid on a dir we do not hold is a leftover from a crashed run (pid reuse).
      const reusedSelf = pid === process.pid && !held.has(resolved);
      if (!reusedSelf && isAlive(pid)) throw new DirLockedError(dir, pid);
      fs.rmSync(file, { force: true }); // stale: retry the exclusive create
    }
  }
  throw new DirLockedError(dir, -1);
}
