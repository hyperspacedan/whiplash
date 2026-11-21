import { z } from "zod";
import { PresenceColorSchema, PresenceNameSchema, type PresenceColor } from "./identity";

/**
 * The only awareness state shape Whiplash reads. Remote states are untrusted:
 * anything failing this schema is ignored. `cursor` is in flow coordinates.
 */
export const AwarenessStateSchema = z.object({
  user: z.object({ name: PresenceNameSchema, color: PresenceColorSchema }),
  cursor: z.object({ x: z.number(), y: z.number() }).nullable(),
});

export type AwarenessState = z.infer<typeof AwarenessStateSchema>;

export type Peer = { clientId: number; name: string; color: PresenceColor; cursor: { x: number; y: number } | null };

/** Parses one state into a Peer, or null if it is invalid. */
export function toPeer(clientId: number, state: unknown): Peer | null {
  const r = AwarenessStateSchema.safeParse(state);
  if (!r.success) return null;
  const { user, cursor } = r.data;
  return { clientId, name: user.name, color: user.color, cursor: cursor ? { x: cursor.x, y: cursor.y } : null };
}

/** Valid remote peers (self excluded), sorted by clientId. */
export function readPeers(states: Map<number, unknown>, selfId: number): Peer[] {
  const peers: Peer[] = [];
  for (const [clientId, state] of states) {
    if (clientId === selfId) continue;
    const peer = toPeer(clientId, state);
    if (peer) peers.push(peer);
  }
  return peers.sort((a, b) => a.clientId - b.clientId);
}
