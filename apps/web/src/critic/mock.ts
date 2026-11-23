import type { AiCritique } from "../domain/critique/aiSchema";
import type { AiComponent } from "../domain/critique/aiView";
import type { CriticClient, CriticInput } from "./types";

/** Design §4.6 "Mock": deterministic output derived from the view alone. */
function critique(view: CriticInput["view"]): AiCritique {
  const byId = new Map(view.components.map((c) => [c.id, c]));
  const pairs = new Map<string, { src: AiComponent; db: AiComponent; edgeIds: string[] }>();
  for (const e of view.connections) {
    if (e.kind !== "traffic") continue;
    const src = byId.get(e.source);
    const db = byId.get(e.target);
    if (!src || !db || db.role !== "database") continue;
    if (src.role !== "gateway" && src.role !== "loadBalancer") continue;
    const key = `${src.id}\u0000${db.id}`;
    const p = pairs.get(key) ?? { src, db, edgeIds: [] };
    p.edgeIds.push(e.id);
    pairs.set(key, p);
  }

  const issues: AiCritique["issues"] = [...pairs.values()].map(({ src, db, edgeIds }) => ({
    category: "unbounded_traffic",
    severity: "high",
    title: `Every request through ${src.label} hits ${db.label}`,
    detail: `${src.label} forwards traffic to ${db.label} with no cache in front, so read load on the database scales with traffic and a spike can exhaust its connections.`,
    nodeIds: [src.id, db.id],
    edgeIds,
    fix: edgeIds.map((edgeId) => ({ op: "insertBetween" as const, edgeId, kind: "redis", label: "Cache" })),
    fixRationale: `A Redis cache between ${src.label} and ${db.label} serves repeated reads and keeps database load flat.`,
  }));

  const gateway = view.components.find((c) => c.role === "gateway");
  if (gateway) {
    issues.push({
      category: "observability",
      severity: "low",
      title: `No tracing or metrics at ${gateway.label}`,
      detail: `${gateway.label} is the entry point, but nothing on the board collects request metrics or traces there. Without them, latency and error spikes are hard to see and to attribute.`,
      nodeIds: [gateway.id],
      edgeIds: [],
      fix: null,
      fixRationale: null,
    });
  }
  return { issues };
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function createMockClient(opts: { delayMs?: number } = {}): CriticClient {
  const delayMs = opts.delayMs ?? 0;
  return {
    provider: "mock",
    model: "mock",
    async complete(input, signal) {
      if (delayMs > 0) await wait(delayMs, signal);
      return critique(input.view);
    },
  };
}
