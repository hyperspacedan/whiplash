"use client";

import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";
import { nextStatus, type ConnectionStatus, type ProviderStatusEvent } from "./connectionStatus";

type StatusStore = {
  get: () => ConnectionStatus;
  subscribe: (onChange: () => void) => () => void;
  destroy: () => void;
};

/**
 * Folds the provider's `status`/`closed` events into a ConnectionStatus.
 * Created right after the provider: its constructor's synchronous
 * `connecting` is the initial value, and the socket opens asynchronously,
 * so no event is missed.
 */
function createStatusStore(provider: WebsocketProvider): StatusStore {
  let status: ConnectionStatus = provider.wsconnected ? "connected" : "connecting";
  const listeners = new Set<() => void>();
  const apply = (event: ProviderStatusEvent) => {
    const next = nextStatus(status, event);
    if (next === status) return;
    status = next;
    listeners.forEach((l) => l());
  };
  const onStatus = ({ status: s }: { status: "connected" | "connecting" | "disconnected" }) => apply(s);
  const onClosed = () => apply("closed");
  provider.on("status", onStatus);
  provider.on("closed", onClosed);
  return {
    get: () => status,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    destroy: () => {
      provider.off("status", onStatus);
      provider.off("closed", onClosed);
      listeners.clear();
    },
  };
}

type Session = { key: string; doc: Y.Doc; provider: WebsocketProvider; status: StatusStore };

const noSubscribe = () => () => {};
const connecting = (): ConnectionStatus => "connecting";

/**
 * One synced Y.Doc per (room, server). The doc and provider are created in an
 * effect (never during render) and destroyed on cleanup, so `doc` is null on
 * the server and on the first client render.
 */
export function useBoardDoc(
  roomId: string,
  wsUrl: string,
): { doc: Y.Doc | null; provider: WebsocketProvider | null; status: ConnectionStatus } {
  const key = `${wsUrl}\n${roomId}`;
  // Service objects only (the doc container + its provider); nodes/edges live inside the doc.
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    const doc = new Y.Doc();
    const provider = new WebsocketProvider(wsUrl, roomId, doc);
    const status = createStatusStore(provider);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- publishing an effect-owned external resource
    setSession({ key, doc, provider, status });
    return () => {
      status.destroy();
      provider.destroy();
      doc.destroy();
    };
  }, [key, roomId, wsUrl]);

  const current = session?.key === key ? session : null;
  const store = current?.status ?? null;
  const subscribe = useCallback((cb: () => void) => (store ? store.subscribe(cb) : noSubscribe()), [store]);
  const getSnapshot = useCallback(() => (store ? store.get() : "connecting"), [store]);
  const status = useSyncExternalStore(subscribe, getSnapshot, connecting);

  return { doc: current?.doc ?? null, provider: current?.provider ?? null, status };
}

/** The live connection status for the top bar; "offline" outside a synced board. */
export const ConnectionStatusContext = createContext<ConnectionStatus>("offline");

export function useConnectionStatus(): ConnectionStatus {
  return useContext(ConnectionStatusContext);
}
