// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ConnectionStatus } from "../../sync/connectionStatus";
import { ConnectionStatusContext } from "../../sync/useBoardDoc";
import { ConnectionPill } from "./TopBar";

const renderPill = (status: ConnectionStatus) =>
  render(
    <ConnectionStatusContext.Provider value={status}>
      <ConnectionPill />
    </ConnectionStatusContext.Provider>,
  );

describe("ConnectionPill", () => {
  afterEach(cleanup);

  it("reads Waking the server… with an amber dot while waking", () => {
    renderPill("waking");
    expect(screen.getByTestId("topbar-connection").getAttribute("data-status")).toBe("waking");
    expect(screen.getByTestId("topbar-connection-label").textContent).toBe("Waking the server…");
    expect(screen.getByTestId("topbar-connection-dot").style.background).toBe("var(--draw-amber)");
  });

  it("still reads Offline when offline", () => {
    renderPill("offline");
    expect(screen.getByTestId("topbar-connection-label").textContent).toBe("Offline");
  });
});
