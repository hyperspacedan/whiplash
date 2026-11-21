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
    ["connecting", "connecting", "connecting"],
    ["connecting", "connected", "connected"],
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

  it("stays offline after a permanent close", () => {
    expect(run("connected", ["disconnected", "closed", "connecting"])).toEqual(["offline", "offline", "offline"]);
  });
});
