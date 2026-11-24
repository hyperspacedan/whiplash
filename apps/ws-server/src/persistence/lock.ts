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

/** Single-process guard for a PGlite data dir. Throws DirLockedError if a live pid holds it. */
export function acquireDirLock(dir: string): { release(): void } {
  const file = path.join(dir, "whiplash.lock");
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, "wx");
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      return {
        release() {
          try {
            fs.rmSync(file, { force: true });
          } catch {
            // best effort
          }
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const pid = Number.parseInt(fs.readFileSync(file, "utf8").trim(), 10);
      if (isAlive(pid)) throw new DirLockedError(dir, pid);
      fs.rmSync(file, { force: true }); // stale: retry the exclusive create
    }
  }
  throw new DirLockedError(dir, -1);
}
