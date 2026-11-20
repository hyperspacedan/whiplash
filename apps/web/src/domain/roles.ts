export const ROLES = [
  "client",
  "edge",
  "gateway",
  "loadBalancer",
  "service",
  "worker",
  "database",
  "cache",
  "queue",
  "stream",
  "storage",
  "search",
  "external",
  "other",
] as const;

export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  client: "Client",
  edge: "Edge",
  gateway: "Gateway",
  loadBalancer: "Load balancer",
  service: "Service",
  worker: "Worker",
  database: "Database",
  cache: "Cache",
  queue: "Queue",
  stream: "Stream",
  storage: "Storage",
  search: "Search",
  external: "External",
  other: "Other",
};
