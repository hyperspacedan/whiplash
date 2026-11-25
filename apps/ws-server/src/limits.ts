export interface Limits {
  maxConnections: number;
  maxConnsPerIp: number;
  maxRooms: number;
  maxConnsPerRoom: number;
  maxNewRoomsPerIpPerMin: number;
  /** Distinct rooms one IP may hold an open connection in. */
  maxRoomsPerIp: number;
  maxAwarenessIds: number;
  msgRate: number;
  msgBurst: number;
  byteRate: number;
  byteBurst: number;
  maxQueuedBytes: number;
  maxQueuedBytesTotal: number;
  maxBacklogBytes: number;
  maxBacklogBytesTotal: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxConnections: 500,
  maxConnsPerIp: 50,
  maxRooms: 50,
  maxConnsPerRoom: 50,
  maxNewRoomsPerIpPerMin: 10,
  maxRoomsPerIp: 25,
  maxAwarenessIds: 4,
  msgRate: 120,
  msgBurst: 600,
  byteRate: 1048576,
  byteBurst: 8388608,
  maxQueuedBytes: 4194304,
  maxQueuedBytesTotal: 67108864,
  maxBacklogBytes: 4194304,
  maxBacklogBytesTotal: 67108864,
};

const ENV_NAMES: Record<keyof Limits, string> = {
  maxConnections: "WS_MAX_CONNECTIONS",
  maxConnsPerIp: "WS_MAX_CONNS_PER_IP",
  maxRooms: "WS_MAX_ROOMS",
  maxConnsPerRoom: "WS_MAX_CONNS_PER_ROOM",
  maxNewRoomsPerIpPerMin: "WS_MAX_NEW_ROOMS_PER_IP_PER_MIN",
  maxRoomsPerIp: "WS_MAX_ROOMS_PER_IP",
  maxAwarenessIds: "WS_MAX_AWARENESS_IDS",
  msgRate: "WS_MSG_RATE",
  msgBurst: "WS_MSG_BURST",
  byteRate: "WS_BYTE_RATE",
  byteBurst: "WS_BYTE_BURST",
  maxQueuedBytes: "WS_MAX_QUEUED_BYTES",
  maxQueuedBytesTotal: "WS_MAX_QUEUED_BYTES_TOTAL",
  maxBacklogBytes: "WS_MAX_BACKLOG_BYTES",
  maxBacklogBytesTotal: "WS_MAX_BACKLOG_BYTES_TOTAL",
};

/** Limits from the environment; a missing, non-integer or non-positive value keeps the default (invalid ones warn). */
export function readLimits(
  env: NodeJS.ProcessEnv,
  warn: (line: string) => void,
): Limits {
  const limits = { ...DEFAULT_LIMITS };
  for (const key of Object.keys(ENV_NAMES) as (keyof Limits)[]) {
    const name = ENV_NAMES[key];
    const raw = env[name];
    if (raw === undefined || raw.trim() === "") continue;
    const s = raw.trim();
    const n = /^\d+$/.test(s) ? Number(s) : NaN;
    if (Number.isSafeInteger(n) && n > 0) {
      limits[key] = n;
    } else {
      warn(`ws-server: ignoring invalid ${name}; using ${DEFAULT_LIMITS[key]}`);
    }
  }
  return limits;
}
