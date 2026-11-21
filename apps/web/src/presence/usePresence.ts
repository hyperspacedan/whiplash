"use client";

import { useReactFlow } from "@xyflow/react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type PointerEvent } from "react";
import type { Awareness } from "y-protocols/awareness";
import { useBoard } from "../components/editor/BoardContext";
import { readPeers, toPeer, type Peer } from "./awarenessState";
import { loadIdentity, saveName, sessionStorageOrNull, type Identity } from "./identity";
import { createThrottle } from "./throttle";

/** ~30 Hz: at most one cursor awareness update per 33 ms. */
export const CURSOR_THROTTLE_MS = 33;

type Snapshot = { self: Peer | null; peers: Peer[] };
const EMPTY: Snapshot = { self: null, peers: [] };

type PresenceSource = { get: () => Snapshot; subscribe: (onChange: () => void) => () => void };

/**
 * Reads presence from an Awareness. The snapshot is recomputed on read but
 * only replaced when its content changes, so React sees a stable reference.
 */
function createPresenceSource(awareness: Awareness): PresenceSource {
  let snap = EMPTY;
  let key = "";
  return {
    get: () => {
      const next: Snapshot = {
        self: toPeer(awareness.clientID, awareness.getLocalState()),
        peers: readPeers(awareness.getStates(), awareness.clientID),
      };
      const nextKey = JSON.stringify(next);
      if (nextKey !== key) {
        snap = next;
        key = nextKey;
      }
      return snap;
    },
    subscribe: (onChange) => {
      awareness.on("change", onChange);
      return () => awareness.off("change", onChange);
    },
  };
}

const noSubscribe = () => () => {};
const empty = () => EMPTY;

/**
 * You and the other people in this room. Without an awareness (no sync
 * provider) there are no peers, and `self` is the tab's stored identity.
 */
export function usePresence(): { self: Peer | null; peers: Peer[]; setName(name: string): void } {
  const { doc, awareness } = useBoard();
  const source = useMemo(() => (awareness ? createPresenceSource(awareness) : null), [awareness]);
  const snap = useSyncExternalStore(source?.subscribe ?? noSubscribe, source?.get ?? empty, empty);
  // The tab identity (name + colour only; not diagram state). Seeds self until
  // the awareness carries it, and is the whole of self without one.
  const [identity, setIdentity] = useState<Identity>(() => loadIdentity(sessionStorageOrNull()));

  const fallbackSelf = useMemo<Peer>(
    () => ({ clientId: awareness?.clientID ?? doc.clientID, name: identity.name, color: identity.color, cursor: null }),
    [awareness, doc, identity],
  );
  const self = snap.self ?? fallbackSelf;

  const setName = useCallback(
    (name: string) => {
      // Build on the published self (a validated palette colour), not the hook-local identity:
      // without sessionStorage the two were drawn separately and can differ.
      const next = saveName(sessionStorageOrNull(), { name: self.name, color: self.color }, name);
      setIdentity(next);
      awareness?.setLocalStateField("user", { name: next.name, color: next.color });
    },
    [awareness, self.color, self.name],
  );

  return { self, peers: snap.peers, setName };
}

/**
 * Publishes your pointer (in flow coordinates) as the awareness `cursor`,
 * throttled; leaving the element publishes `cursor: null` at once.
 */
export function useCursorPublisher(): {
  onPointerMove: (e: PointerEvent) => void;
  onPointerLeave: () => void;
} {
  const { awareness } = useBoard();
  const { screenToFlowPosition } = useReactFlow();
  const throttle = useMemo(
    () =>
      awareness
        ? createThrottle<{ x: number; y: number } | null>(
            (cursor) => awareness.setLocalStateField("cursor", cursor),
            CURSOR_THROTTLE_MS,
          )
        : null,
    [awareness],
  );
  useEffect(() => () => throttle?.cancel(), [throttle]);

  const onPointerMove = useCallback(
    (e: PointerEvent) => {
      if (!throttle) return;
      const { x, y } = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      if (Number.isFinite(x) && Number.isFinite(y)) throttle.push({ x, y });
    },
    [throttle, screenToFlowPosition],
  );
  const onPointerLeave = useCallback(() => {
    throttle?.push(null);
    throttle?.flush();
  }, [throttle]);

  return { onPointerMove, onPointerLeave };
}
