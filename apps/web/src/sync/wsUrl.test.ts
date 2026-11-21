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
    [" wss://sync.example.com/yjs/ ", "wss://sync.example.com/yjs"],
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
});
