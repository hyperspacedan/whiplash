// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FakeProvider = {
  connect: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  off: ReturnType<typeof vi.fn>;
  wsconnected: boolean;
  synced: boolean;
};

const h = vi.hoisted(() => ({ created: [] as unknown[], connectError: null as Error | null }));

vi.mock("y-websocket", () => ({
  WebsocketProvider: class {
    connect = vi.fn(() => {
      if (h.connectError) throw h.connectError;
    });
    destroy = vi.fn();
    on = vi.fn();
    off = vi.fn();
    wsconnected = false;
    synced = false;
    messageHandlers: unknown[] = [];
    constructor() {
      h.created.push(this);
    }
  },
}));

import { WAKE_FALLBACK_MS } from "./connectionStatus";
import { MESSAGE_REFUSAL } from "./refusal";
import { useBoardDoc } from "./useBoardDoc";

const providers = () => h.created as FakeProvider[];

/** Call every handler the hook registered for `event` on `p`. */
const emit = (p: FakeProvider, event: string, arg?: unknown) =>
  act(() => {
    for (const [name, fn] of p.on.mock.calls) if (name === event) (fn as (a: unknown) => void)(arg);
  });
const close = (p: FakeProvider, code: number) => emit(p, "connection-close", { code });
const status = (p: FakeProvider, s: "connected" | "connecting" | "disconnected") => emit(p, "status", { status: s });
/**
 * A real 4429/4503 refusal: the server accepts the upgrade, so the socket opens (y-websocket
 * reports `connected`), then closes with `code` without ever syncing.
 */
const refuse = (p: FakeProvider, code: number) => {
  p.wsconnected = true;
  status(p, "connected");
  close(p, code);
  p.wsconnected = false;
  status(p, "disconnected");
};

describe("useBoardDoc lifecycle", () => {
  beforeEach(() => {
    h.created.length = 0;
    h.connectError = null;
  });
  afterEach(() => vi.restoreAllMocks());

  it("creates one doc and one provider and connects once", () => {
    const { result } = renderHook(() => useBoardDoc("room-a", "ws://x"));
    expect(providers()).toHaveLength(1);
    expect(providers()[0].connect).toHaveBeenCalledTimes(1);
    expect(result.current.doc).not.toBeNull();
    expect(result.current.provider).toBe(providers()[0]);
    expect(result.current.status).toBe("connecting");
  });

  it("installs the refusal-message handler on the provider", () => {
    renderHook(() => useBoardDoc("room-a", "ws://x"));
    const p = providers()[0] as unknown as { messageHandlers: unknown[] };
    expect(typeof p.messageHandlers[MESSAGE_REFUSAL]).toBe("function");
  });

  it("destroys the doc and provider on unmount", () => {
    const { result, unmount } = renderHook(() => useBoardDoc("room-a", "ws://x"));
    const doc = result.current.doc!;
    const destroyDoc = vi.spyOn(doc, "destroy");
    unmount();
    expect(providers()[0].destroy).toHaveBeenCalledTimes(1);
    expect(destroyDoc).toHaveBeenCalledTimes(1);
  });

  it("replaces the pair when the roomId changes", () => {
    const { result, rerender } = renderHook(({ room }) => useBoardDoc(room, "ws://x"), {
      initialProps: { room: "room-a" },
    });
    const firstDoc = result.current.doc!;
    const destroyFirst = vi.spyOn(firstDoc, "destroy");
    rerender({ room: "room-b" });
    expect(providers()).toHaveLength(2);
    expect(providers()[0].destroy).toHaveBeenCalledTimes(1);
    expect(destroyFirst).toHaveBeenCalledTimes(1);
    expect(providers()[1].destroy).not.toHaveBeenCalled();
    expect(result.current.doc).not.toBe(firstDoc);
    expect(result.current.provider).toBe(providers()[1]);
  });

  it("goes offline with no provider when connect() throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.connectError = new Error("bad url");
    const { result } = renderHook(() => useBoardDoc("room-a", "nope"));
    expect(result.current.status).toBe("offline");
    expect(result.current.provider).toBeNull();
    expect(result.current.doc).not.toBeNull();
    expect(providers()[0].destroy).toHaveBeenCalledTimes(1);
  });

  it("leaves exactly one live pair under StrictMode", () => {
    const { result } = renderHook(() => useBoardDoc("room-a", "ws://x"), { wrapper: StrictMode });
    const live = providers().filter((p) => p.destroy.mock.calls.length === 0);
    expect(live).toHaveLength(1);
    expect(result.current.provider).toBe(live[0]);
  });

  describe("cool-down reconnect", () => {
    type CloseHandler = (e: { code: number } | null) => void;
    const closeHandler = (p: FakeProvider): CloseHandler =>
      p.on.mock.calls.find((c) => c[0] === "connection-close")![1] as CloseHandler;

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("reconnects 10 s after a 4429 close, not before", () => {
      renderHook(() => useBoardDoc("room-a", "ws://x"));
      const p = providers()[0];
      act(() => closeHandler(p)({ code: 4429 }));
      expect(p.connect).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(9_999);
      expect(p.connect).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(p.connect).toHaveBeenCalledTimes(2);
    });

    it("does not reconnect after a permanent close", () => {
      renderHook(() => useBoardDoc("room-a", "ws://x"));
      const p = providers()[0];
      act(() => closeHandler(p)({ code: 4430 }));
      vi.advanceTimersByTime(60_000);
      expect(p.connect).toHaveBeenCalledTimes(1);
    });

    it("cancels the pending reconnect on unmount", () => {
      const { unmount } = renderHook(() => useBoardDoc("room-a", "ws://x"));
      const p = providers()[0];
      act(() => closeHandler(p)({ code: 4503 }));
      unmount();
      vi.advanceTimersByTime(20_000);
      expect(p.connect).toHaveBeenCalledTimes(1);
    });
  });

  describe("close notices", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("shows a repeated refusal's notice once until a connection syncs again", () => {
      const onNotice = vi.fn();
      renderHook(() => useBoardDoc("room-a", "ws://x", onNotice));
      const p = providers()[0];
      refuse(p, 4429);
      vi.advanceTimersByTime(10_000);
      refuse(p, 4429);
      vi.advanceTimersByTime(10_000);
      refuse(p, 4429);
      expect(onNotice).toHaveBeenCalledTimes(1);
      expect(onNotice).toHaveBeenCalledWith("You're sending changes too fast; reconnecting shortly.");
      // A different notice still shows.
      refuse(p, 4503);
      expect(onNotice).toHaveBeenCalledTimes(2);
      // A connection that synced, then is refused with the same code: shown again.
      emit(p, "sync", true);
      emit(p, "sync", false);
      refuse(p, 4503);
      expect(onNotice).toHaveBeenCalledTimes(3);
    });
  });

  describe("waking a sleeping server", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("reads failed attempts before the first connection as waking", () => {
      const { result } = renderHook(() => useBoardDoc("room-a", "ws://x", undefined, { sleeps: true }));
      const p = providers()[0];
      expect(result.current.status).toBe("waking");
      emit(p, "connection-error");
      emit(p, "connection-close", { code: 1006 });
      status(p, "connecting");
      expect(result.current.status).toBe("waking");
    });

    it("keeps waking through an open that is refused before it syncs", () => {
      const { result } = renderHook(() => useBoardDoc("room-a", "ws://x", undefined, { sleeps: true }));
      const p = providers()[0];
      refuse(p, 4503);
      expect(result.current.status).toBe("waking");
      status(p, "connecting");
      expect(result.current.status).toBe("waking");
    });

    it("shows the real status once synced, and a later drop never reads waking", () => {
      const { result } = renderHook(() => useBoardDoc("room-a", "ws://x", undefined, { sleeps: true }));
      const p = providers()[0];
      status(p, "connected");
      emit(p, "sync", true);
      expect(result.current.status).toBe("connected");
      emit(p, "sync", false);
      status(p, "disconnected");
      expect(result.current.status).toBe("offline");
      status(p, "connecting");
      expect(result.current.status).toBe("offline");
      act(() => vi.advanceTimersByTime(WAKE_FALLBACK_MS));
      expect(result.current.status).toBe("offline");
    });

    it.each([4403, 4430])("ends waking at once on a permanent refusal (%i)", (code) => {
      const { result } = renderHook(() => useBoardDoc("room-a", "ws://x", undefined, { sleeps: true }));
      const p = providers()[0];
      expect(result.current.status).toBe("waking");
      // The server accepts the upgrade, then closes; y-websocket stops and emits `closed`.
      refuse(p, code);
      emit(p, "closed", { code });
      expect(result.current.status).toBe("offline");
    });

    it.each([4429, 4503])("keeps waking through a %i refusal, which is retried after a cool-down", (code) => {
      const { result } = renderHook(() => useBoardDoc("room-a", "ws://x", undefined, { sleeps: true }));
      const p = providers()[0];
      refuse(p, code);
      emit(p, "closed", { code });
      expect(result.current.status).toBe("waking");
    });

    it("falls back to offline after 90 s without a connection", () => {
      const { result } = renderHook(() => useBoardDoc("room-a", "ws://x", undefined, { sleeps: true }));
      const p = providers()[0];
      emit(p, "connection-close", { code: 1006 });
      act(() => vi.advanceTimersByTime(WAKE_FALLBACK_MS - 1));
      expect(result.current.status).toBe("waking");
      act(() => vi.advanceTimersByTime(1));
      expect(result.current.status).toBe("offline");
    });

    it("does not show Live for an open socket that never syncs", () => {
      const { result } = renderHook(() => useBoardDoc("room-a", "ws://x"));
      const p = providers()[0];
      p.wsconnected = true;
      status(p, "connected");
      expect(result.current.status).toBe("connecting");
      emit(p, "sync", true);
      expect(result.current.status).toBe("connected");
      // A drop clears sync before the status event; a reopened socket is not Live until it syncs again.
      emit(p, "sync", false);
      status(p, "disconnected");
      status(p, "connected");
      expect(result.current.status).toBe("connecting");
    });

    it("keeps waking while a socket is open but not yet synced", () => {
      const { result } = renderHook(() => useBoardDoc("room-a", "ws://x", undefined, { sleeps: true }));
      const p = providers()[0];
      status(p, "connected");
      expect(result.current.status).toBe("waking");
      emit(p, "sync", true);
      expect(result.current.status).toBe("connected");
    });

    it("behaves as before without sleeps", () => {
      const { result } = renderHook(() => useBoardDoc("room-a", "ws://x"));
      const p = providers()[0];
      expect(result.current.status).toBe("connecting");
      emit(p, "connection-close", { code: 1006 });
      expect(result.current.status).toBe("offline");
    });
  });
});
