import type { Role } from "./roles";

export interface CatalogEntry {
  kind: string;
  name: string;
  role: Role;
  description: string;
  /** lucide-react export name */
  icon: string;
  /** tailwind color token, e.g. 'sky' */
  accent: string;
}

export const CATALOG: readonly CatalogEntry[] = [
  { kind: "webClient", name: "Web Client", role: "client", description: "Browser-based client that sends requests to your system.", icon: "Globe", accent: "slate" },
  { kind: "mobileClient", name: "Mobile Client", role: "client", description: "Native mobile app that calls your backend APIs.", icon: "Smartphone", accent: "slate" },
  { kind: "cdn", name: "CDN", role: "edge", description: "Caches static content at edge locations close to users.", icon: "Cloud", accent: "cyan" },
  { kind: "dns", name: "DNS", role: "edge", description: "Resolves domain names to the addresses of your entry points.", icon: "Network", accent: "cyan" },
  { kind: "waf", name: "WAF", role: "edge", description: "Web application firewall that filters malicious traffic.", icon: "ShieldCheck", accent: "cyan" },
  { kind: "apiGateway", name: "API Gateway", role: "gateway", description: "Single entry point handling routing, auth and rate limiting.", icon: "DoorOpen", accent: "violet" },
  { kind: "loadBalancer", name: "Load Balancer", role: "loadBalancer", description: "Distributes incoming traffic across multiple instances.", icon: "Split", accent: "indigo" },
  { kind: "microservice", name: "Microservice", role: "service", description: "Independently deployable service owning one business capability.", icon: "Box", accent: "sky" },
  { kind: "authService", name: "Auth Service", role: "service", description: "Handles authentication, sessions and token issuance.", icon: "KeyRound", accent: "sky" },
  { kind: "notificationService", name: "Notification Service", role: "service", description: "Delivers email, push and SMS notifications to users.", icon: "Bell", accent: "sky" },
  { kind: "worker", name: "Worker", role: "worker", description: "Background processor consuming jobs asynchronously.", icon: "Cog", accent: "teal" },
  { kind: "scheduler", name: "Scheduler", role: "worker", description: "Runs jobs on a schedule, like cron.", icon: "Clock", accent: "teal" },
  { kind: "postgres", name: "PostgreSQL", role: "database", description: "Relational database with strong consistency and SQL.", icon: "Database", accent: "emerald" },
  { kind: "mysql", name: "MySQL", role: "database", description: "Popular relational database for transactional workloads.", icon: "Database", accent: "emerald" },
  { kind: "nosql", name: "NoSQL Store", role: "database", description: "Horizontally scalable key-value or document database.", icon: "DatabaseZap", accent: "emerald" },
  { kind: "redis", name: "Redis", role: "cache", description: "In-memory cache for low-latency reads and ephemeral data.", icon: "Zap", accent: "red" },
  { kind: "queue", name: "Message Queue", role: "queue", description: "Buffers messages so producers and consumers are decoupled.", icon: "ListOrdered", accent: "amber" },
  { kind: "eventStream", name: "Event Stream", role: "stream", description: "Ordered, replayable log of events for many consumers.", icon: "Waves", accent: "orange" },
  { kind: "objectStorage", name: "Object Storage", role: "storage", description: "Durable blob storage for files, images and backups.", icon: "HardDrive", accent: "lime" },
  { kind: "dataWarehouse", name: "Data Warehouse", role: "storage", description: "Columnar store optimized for analytics queries.", icon: "Warehouse", accent: "lime" },
  { kind: "searchIndex", name: "Search Index", role: "search", description: "Full-text search engine over indexed documents.", icon: "Search", accent: "fuchsia" },
  { kind: "externalApi", name: "External API", role: "external", description: "Third-party service your system depends on.", icon: "ExternalLink", accent: "zinc" },
];

const BY_KIND = new Map(CATALOG.map((c) => [c.kind, c]));

export function getCatalogEntry(kind: string): CatalogEntry | undefined {
  return BY_KIND.get(kind);
}
