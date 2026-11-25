// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionStatus } from "../../sync/connectionStatus";
import { ConnectionStatusContext } from "../../sync/useBoardDoc";
import { WAKING_BANNER_DELAY_MS, WakingBanner } from "./WakingBanner";

const tree = (status: ConnectionStatus) => (
  <ConnectionStatusContext.Provider value={status}>
    <WakingBanner />
  </ConnectionStatusContext.Provider>
);
const banner = () => screen.queryByTestId("waking-banner");

describe("WakingBanner", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("shows the waking copy once still waking after 1.5 s", () => {
    expect(WAKING_BANNER_DELAY_MS).toBe(1_500);
    render(tree("waking"));
    act(() => vi.advanceTimersByTime(WAKING_BANNER_DELAY_MS - 1));
    expect(banner()).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(banner()?.textContent).toBe("Waking the server — this can take up to a minute");
  });

  it("never flashes for an awake server that connects within the delay", () => {
    const { rerender } = render(tree("waking"));
    act(() => vi.advanceTimersByTime(800));
    rerender(tree("connected"));
    act(() => vi.advanceTimersByTime(5_000));
    expect(banner()).toBeNull();
  });

  it("restarts the delay when waking resumes", () => {
    const { rerender } = render(tree("waking"));
    act(() => vi.advanceTimersByTime(WAKING_BANNER_DELAY_MS));
    rerender(tree("connected"));
    expect(banner()).toBeNull();
    rerender(tree("waking"));
    expect(banner()).toBeNull();
    act(() => vi.advanceTimersByTime(WAKING_BANNER_DELAY_MS));
    expect(banner()).not.toBeNull();
  });

  it.each<ConnectionStatus>(["connecting", "connected", "offline"])("renders nothing while %s", (status) => {
    render(tree(status));
    act(() => vi.advanceTimersByTime(5_000));
    expect(banner()).toBeNull();
  });
});
