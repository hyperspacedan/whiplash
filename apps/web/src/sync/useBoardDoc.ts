"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";
import { closeNotice } from "./closeNotice";
import {
  nextStatus,
  WAKE_FALLBACK_MS,
  wakingStatus,
  type ConnectionStatus,
  type ProviderStatusEvent,
} from "./connectionStatus";
import { cooldownMs, shouldReconnect } from "./reconnect";
import { installRefusalHandler } from "./refusal";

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
 *
 * With `sleeps` (a server that sleeps when idle), the status reads `waking`
 * until the first connection syncs, `WAKE_FALLBACK_MS` has passed, or the
 * server refuses the client for good (e.g. 4403, 4430: the provider emits
 * `closed` and stops). A socket that opens and is then refused with a
 * cool-down (4429, 4503) never syncs and is retried, so it doesn't count.
 *
 * An open socket reads `connecting` (or `waking`) until it has synced: an
 * opened socket alone doesn't mean the board is shared with anyone.
 */
function createStatusStore(provider: WebsocketProvider, sleeps: boolean): StatusStore {
  let status: ConnectionStatus = provider.wsconnected ? "connected" : "connecting";
  const wake = { sleeps, opened: provider.synced, expired: false };
  /** Whether the current connection has synced; an open socket isn't Live until it has. */
  let synced = provider.synced;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const wakeTimer = sleeps
    ? setTimeout(() => {
        wake.expired = true;
        notify();
      }, WAKE_FALLBACK_MS)
    : null;
  const apply = (event: ProviderStatusEvent) => {
    const next = nextStatus(status, event);
    if (next === status) return;
    status = next;
    notify();
  };
  const onSync = (isSynced: boolean) => {
    if (isSynced === synced) return;
    synced = isSynced;
    if (isSynced) wake.opened = true;
    notify();
  };
  const onStatus = ({ status: s }: { status: "connected" | "connecting" | "disconnected" }) => apply(s);
  const onClosed = (event: { code: number } | null) => {
    // A permanent refusal: nothing is waking, so stop saying so.
    if (sleeps && !wake.expired && event && cooldownMs(event.code) === null) {
      wake.expired = true;
      notify();
    }
    apply("closed");
  };
  const onSocketError = () => apply("connection-error");
  const onSocketClose = () => apply("connection-close");
  provider.on("status", onStatus);
  provider.on("closed", onClosed);
  provider.on("connection-error", onSocketError);
  provider.on("connection-close", onSocketClose);
  provider.on("sync", onSync);
  return {
    get: () => wakingStatus(status === "connected" && !synced ? "connecting" : status, wake),
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    destroy: () => {
      if (wakeTimer) clearTimeout(wakeTimer);
      provider.off("status", onStatus);
      provider.off("closed", onClosed);
      provider.off("connection-error", onSocketError);
      provider.off("connection-close", onSocketClose);
      provider.off("sync", onSync);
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
  opts?: { sleeps?: boolean },
): { doc: Y.Doc | null; provider: WebsocketProvider | null; status: ConnectionStatus } {
  const key = `${wsUrl}\n${roomId}`;
  const sleeps = opts?.sleeps ?? false;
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
    // The server's refusal message stands in for close frames a proxy drops.
    installRefusalHandler(provider);
    // `event` is null when the client closed the socket itself.
    let cooldown: ReturnType<typeof setTimeout> | null = null;
    // The last notice shown; not repeated (e.g. on every cool-down retry) until a connection syncs
    // again. Not on open: the server sends 4429/4503 after accepting the upgrade, so a refused
    // socket opens first, but it never syncs.
    let lastNotice: string | null = null;
    const onSync = (synced: boolean) => {
      if (synced) lastNotice = null;
    };
    const onConnectionClose = (event: CloseEvent | null) => {
      if (!event) return;
      const text = closeNotice(event.code);
      if (text && text !== lastNotice) {
        lastNotice = text;
        onNoticeRef.current?.(text);
      }
      // The provider stops retrying for these codes; retry after the cool-down (each refusal re-arms it).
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
    provider.on("sync", onSync);
    let status = OFFLINE_STORE;
    try {
      // Throws synchronously (via `new WebSocket`) for a malformed URL; the board still works locally.
      provider.connect();
      status = createStatusStore(provider, sleeps);
    } catch (err) {
      console.error(`Whiplash: could not connect to ${wsUrl}; editing locally only.`, err);
      provider.destroy();
      provider = null;
    }
    setSession({ key, doc, provider, status });
    return () => {
      if (cooldown) clearTimeout(cooldown);
      status.destroy();
      provider?.destroy();
      doc.destroy();
    };
  }, [key, roomId, wsUrl, sleeps]);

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
