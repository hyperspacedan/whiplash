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
    constructor() {
      h.created.push(this);
    }
  },
}));

import { useBoardDoc } from "./useBoardDoc";

const providers = () => h.created as FakeProvider[];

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
});
