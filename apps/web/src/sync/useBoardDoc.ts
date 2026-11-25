"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";
import { closeNotice } from "./closeNotice";
import { nextStatus, type ConnectionStatus, type ProviderStatusEvent } from "./connectionStatus";
import { cooldownMs, shouldReconnect } from "./reconnect";

type StatusStore = {
  get: () => ConnectionStatus;
  subscribe: (onChange: () => void) => () => void;
  destroy: () => void;
};

/**
 * Folds the provider's status and socket events into a ConnectionStatus.
 * Created right after `connect()`: its synchronous `connecting` is the
 * initial value, and the socket opens (or fails) asynchronously, so no
 * later event is missed.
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
  const onSocketError = () => apply("connection-error");
  const onSocketClose = () => apply("connection-close");
  provider.on("status", onStatus);
  provider.on("closed", onClosed);
  provider.on("connection-error", onSocketError);
  provider.on("connection-close", onSocketClose);
  return {
    get: () => status,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    destroy: () => {
      provider.off("status", onStatus);
      provider.off("closed", onClosed);
      provider.off("connection-error", onSocketError);
      provider.off("connection-close", onSocketClose);
      listeners.clear();
    },
  };
}

/** For a doc whose provider couldn't be created: permanently offline. */
const OFFLINE_STORE: StatusStore = {
  get: () => "offline",
  subscribe: () => () => {},
  destroy: () => {},
};

type Session = { key: string; doc: Y.Doc; provider: WebsocketProvider | null; status: StatusStore };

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
  onNotice?: (text: string) => void,
): { doc: Y.Doc | null; provider: WebsocketProvider | null; status: ConnectionStatus } {
  const key = `${wsUrl}\n${roomId}`;
  // Service objects only (the doc container + its provider); nodes/edges live inside the doc.
  const [session, setSession] = useState<Session | null>(null);
  // Latest callback without re-creating the provider when its identity changes.
  const onNoticeRef = useRef(onNotice);
  useEffect(() => {
    onNoticeRef.current = onNotice;
  }, [onNotice]);

  useEffect(() => {
    const doc = new Y.Doc();
    // Constructed unconnected so a failing connect() can be cleaned up: the
    // constructor already registers doc/awareness listeners and intervals.
    let provider: WebsocketProvider | null = new WebsocketProvider(wsUrl, roomId, doc, {
      connect: false,
      shouldReconnect: (e) => shouldReconnect(e.code),
    });
    // `event` is null when the client closed the socket itself.
    let cooldown: ReturnType<typeof setTimeout> | null = null;
    const onConnectionClose = (event: CloseEvent | null) => {
      if (!event) return;
      const text = closeNotice(event.code);
      if (text) onNoticeRef.current?.(text);
      // The provider stops retrying for these codes; try once more after the cool-down.
      const wait = cooldownMs(event.code);
      if (wait !== null && provider) {
        if (cooldown) clearTimeout(cooldown);
        cooldown = setTimeout(() => {
          cooldown = null;
          provider?.connect();
        }, wait);
      }
    };
    provider.on("connection-close", onConnectionClose);
    let status = OFFLINE_STORE;
    try {
      // Throws synchronously (via `new WebSocket`) for a malformed URL; the board still works locally.
      provider.connect();
      status = createStatusStore(provider);
    } catch (err) {
      console.error(`Whiplash: could not connect to ${wsUrl}; editing locally only.`, err);
      provider.destroy();
      provider = null;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- publishing an effect-owned external resource
    setSession({ key, doc, provider, status });
    return () => {
      if (cooldown) clearTimeout(cooldown);
      status.destroy();
      provider?.destroy();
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
