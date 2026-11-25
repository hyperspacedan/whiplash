import { describe, expect, it, vi } from "vitest";
import { DEFAULT_WS_URL, resolveWsUrl } from "./wsUrl";

describe("resolveWsUrl", () => {
  it("defaults when unset or blank, without warning", () => {
    const warn = vi.fn();
    expect(resolveWsUrl(undefined, warn)).toBe(DEFAULT_WS_URL);
    expect(resolveWsUrl("", warn)).toBe(DEFAULT_WS_URL);
    expect(resolveWsUrl("   ", warn)).toBe(DEFAULT_WS_URL);
    expect(warn).not.toHaveBeenCalled();
    expect(DEFAULT_WS_URL).toBe("ws://localhost:1234");
  });

  it.each([
    ["ws://localhost:1334", "ws://localhost:1334"],
    ["wss://sync.example.com", "wss://sync.example.com"],
    ["wss://h.onrender.com/", "wss://h.onrender.com"],
    [" wss://sync.example.com/ ", "wss://sync.example.com"],
  ])("accepts %j", (raw, expected) => {
    const warn = vi.fn();
    expect(resolveWsUrl(raw, warn)).toBe(expected);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(["localhost:1234", "ws://bad host", "/r", "http://localhost:1234", "not a url"])(
    "falls back to the default and warns for %j",
    (raw) => {
      const warn = vi.fn();
      expect(resolveWsUrl(raw, warn)).toBe(DEFAULT_WS_URL);
      expect(warn).toHaveBeenCalledOnce();
    },
  );

  it.each(["wss://user:pw@h", "wss://h/?x=1", "wss://h/#a", "wss://h/prefix", "wss://h/yjs/"])(
    "rejects %j (not a bare origin)",
    (raw) => {
      const warn = vi.fn();
      expect(resolveWsUrl(raw, warn)).toBe(DEFAULT_WS_URL);
      expect(warn).toHaveBeenCalledOnce();
    },
  );

  it("never passes credentials to onInvalid", () => {
    for (const raw of ["wss://user:pw@h", "user:pw@h", "http://u:pw@h/x"]) {
      const warn = vi.fn();
      resolveWsUrl(raw, warn);
      expect(warn).toHaveBeenCalledOnce();
      expect(String(warn.mock.calls[0][0])).not.toContain("pw");
    }
  });
});
