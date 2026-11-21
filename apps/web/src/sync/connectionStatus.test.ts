import { describe, expect, it } from "vitest";
import { nextStatus, type ConnectionStatus, type ProviderStatusEvent } from "./connectionStatus";

const run = (start: ConnectionStatus, events: ProviderStatusEvent[]) => {
  const out: ConnectionStatus[] = [];
  let s = start;
  for (const e of events) out.push((s = nextStatus(s, e)));
  return out;
};

describe("nextStatus", () => {
  it.each<[ConnectionStatus, ProviderStatusEvent, ConnectionStatus]>([
    // A second `connecting` while still connecting is a retry: the first attempt never opened.
    ["connecting", "connecting", "offline"],
    ["connecting", "connected", "connected"],
    // A socket that never opens only reports connection-error / connection-close.
    ["connecting", "connection-error", "offline"],
    ["connecting", "connection-close", "offline"],
    ["offline", "connection-error", "offline"],
    ["offline", "connection-close", "offline"],
    // While connected these are followed by `disconnected`, which does the transition.
    ["connected", "connection-error", "connected"],
    ["connected", "connection-close", "connected"],
    ["connecting", "disconnected", "offline"],
    ["connecting", "closed", "offline"],
    ["connected", "disconnected", "offline"],
    ["connected", "connecting", "connecting"],
    ["connected", "closed", "offline"],
    ["offline", "connecting", "offline"],
    ["offline", "connected", "connected"],
    ["offline", "disconnected", "offline"],
    ["offline", "closed", "offline"],
  ])("%s + %s -> %s", (prev, event, expected) => {
    expect(nextStatus(prev, event)).toBe(expected);
  });

  it("connected -> disconnected -> connecting -> connected", () => {
    expect(run("connecting", ["connected", "disconnected", "connecting", "connected"])).toEqual([
      "connected",
      "offline",
      "offline",
      "connected",
    ]);
  });

  it("an unreachable server on first load goes offline and recovers when it comes up", () => {
    expect(run("connecting", ["connection-error", "connection-close", "connecting", "connection-close", "connecting", "connected"])).toEqual([
      "offline",
      "offline",
      "offline",
      "offline",
      "offline",
      "connected",
    ]);
  });

  it("stays offline after a permanent close", () => {
    expect(run("connected", ["disconnected", "closed", "connecting"])).toEqual(["offline", "offline", "offline"]);
  });
});
