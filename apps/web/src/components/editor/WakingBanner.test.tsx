// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ConnectionStatus } from "../../sync/connectionStatus";
import { ConnectionStatusContext } from "../../sync/useBoardDoc";
import { WakingBanner } from "./WakingBanner";

const renderBanner = (status: ConnectionStatus) =>
  render(
    <ConnectionStatusContext.Provider value={status}>
      <WakingBanner />
    </ConnectionStatusContext.Provider>,
  );

describe("WakingBanner", () => {
  afterEach(cleanup);

  it("shows the waking copy while waking", () => {
    renderBanner("waking");
    expect(screen.getByTestId("waking-banner").textContent).toBe("Waking the server — this can take up to a minute");
  });

  it.each<ConnectionStatus>(["connecting", "connected", "offline"])("renders nothing while %s", (status) => {
    renderBanner(status);
    expect(screen.queryByTestId("waking-banner")).toBeNull();
  });
});
