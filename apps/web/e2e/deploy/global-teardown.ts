import { execFileSync } from "node:child_process";
import { COMPOSE_ARGS, COMPOSE_ENV, DEPLOYED, REPO_ROOT } from "./target";

/** Stops and removes the local deploy stack (containers, network and its throwaway volume). */
export default function globalTeardown() {
  if (DEPLOYED) return;
  execFileSync("docker", ["compose", ...COMPOSE_ARGS, "down", "-v"], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...COMPOSE_ENV },
    stdio: "inherit",
  });
}
