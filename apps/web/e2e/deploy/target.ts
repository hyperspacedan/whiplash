import path from "node:path";

/*
 * What the deploy-stack suite runs against. With E2E_BASE_URL set it targets a real deployment
 * (E2E_WS_URL is then its ws-server); otherwise the local Docker stack from docker-compose.yml.
 */

export const DEPLOYED = Boolean(process.env.E2E_BASE_URL);
export const BASE_URL = process.env.E2E_BASE_URL || "http://localhost:3102";
export const WS_URL = (process.env.E2E_WS_URL || "ws://localhost:1336").replace(/\/+$/, "");

export const REPO_ROOT = path.resolve(__dirname, "../../../..");
// Its own compose project and host Postgres port, so a dev `docker compose up postgres`
// (5432, default project) is neither clashed with nor torn down.
export const COMPOSE_ARGS = ["-p", "whiplash-deploy-e2e", "--profile", "deploy"];
export const COMPOSE_ENV = { POSTGRES_PORT: "55432" };
