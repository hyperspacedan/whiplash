// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Peer } from "../../presence/awarenessState";

const h = vi.hoisted(() => ({ peers: [] as Peer[] }));

vi.mock("../../presence/usePresence", () => ({
  usePresence: () => ({
    self: { clientId: 0, name: "Me", color: "#000", cursor: null },
    peers: h.peers,
    setName: vi.fn(),
  }),
}));

import { MAX_AVATARS, PresenceStack } from "./PresenceStack";

const makePeers = (n: number): Peer[] =>
  Array.from({ length: n }, (_, i) => ({
    clientId: i + 1,
    name: `Peer ${i + 1}`,
    color: "#123456" as Peer["color"],
    cursor: null,
  }));

describe("PresenceStack overflow", () => {
  afterEach(cleanup);

  it("caps avatars at MAX_AVATARS and summarises the rest in a +N chip", () => {
    expect(MAX_AVATARS).toBe(5);
    h.peers = makePeers(8);
    render(<PresenceStack />);
    expect(screen.getAllByTestId(/^presence-avatar-/)).toHaveLength(5);
    const chip = screen.getByTestId("presence-overflow");
    expect(chip.textContent).toBe("+3");
    expect(chip.getAttribute("title")).toBe("Peer 6, Peer 7, Peer 8");
  });

  it("shows no chip at the cap", () => {
    h.peers = makePeers(5);
    render(<PresenceStack />);
    expect(screen.getAllByTestId(/^presence-avatar-/)).toHaveLength(5);
    expect(screen.queryByTestId("presence-overflow")).toBeNull();
  });
});
