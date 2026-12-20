// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Rect } from "../../tour/geometry";
import { BoardTour } from "./BoardTour";
import { TOUR_MODAL_RECHECK_MS } from "../../tour/timing";
import { TourProvider, useTour } from "./TourContext";

const jsdomViewport = { width: window.innerWidth, height: window.innerHeight };
function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: height });
}

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true;
  // The board fixture is laid out for a 1280x800 window (targets off-screen count as missing).
  setViewport(1280, 800);
});
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false;
  setViewport(jsdomViewport.width, jsdomViewport.height);
});

const fixtures: HTMLElement[] = [];

function add(id: string, r: Rect): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("data-tour", id);
  setRect(el, r);
  document.body.appendChild(el);
  fixtures.push(el);
  return el;
}

function setRect(el: HTMLElement, r: Rect) {
  el.getBoundingClientRect = () =>
    ({ ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON() {} }) as DOMRect;
}

/** Board fixture without the custom section and custom button (step 3 is unavailable). */
function board() {
  return {
    palette: add("palette", { top: 48, left: 0, width: 240, height: 700 }),
    canvas: add("canvas", { top: 48, left: 240, width: 750, height: 700 }),
    inspector: add("inspector", { top: 48, left: 990, width: 290, height: 300 }),
    run: add("run-critique", { top: 8, left: 900, width: 110, height: 32 }),
    panel: add("critique-panel", { top: 350, left: 990, width: 290, height: 400 }),
    settings: add("settings", { top: 8, left: 1020, width: 32, height: 32 }),
    presence: add("presence", { top: 8, left: 1060, width: 60, height: 32 }),
    connection: add("connection", { top: 8, left: 1125, width: 60, height: 32 }),
    share: add("share", { top: 8, left: 1190, width: 70, height: 32 }),
  };
}

/** Motion writes styles on animation frames. */
const flushFrames = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });

const progress = () => screen.getByTestId("tour-progress").textContent;
const next = () => fireEvent.click(screen.getByTestId("tour-next"));
const back = () => fireEvent.click(screen.getByTestId("tour-back"));
const key = (k: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: k, ...init });

afterEach(() => {
  cleanup();
  for (const el of fixtures.splice(0)) el.remove();
});

describe("BoardTour", () => {
  it("opens on the welcome step, centred, with Back disabled", () => {
    board();
    render(<BoardTour open onClose={vi.fn()} />);
    expect(progress()).toBe("1 of 9");
    expect(screen.getByTestId("tour-title").textContent).toBe("Welcome to Whiplash");
    expect((screen.getByTestId("tour-back") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId("tour-spotlight")).toBeNull();
    const card = screen.getByTestId("tour-card");
    expect(card.getAttribute("role")).toBe("dialog");
    expect(card.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(card.getAttribute("aria-labelledby")!)).toBe(screen.getByTestId("tour-title"));
    expect(document.activeElement).toBe(screen.getByTestId("tour-next"));
  });

  it("skips unavailable steps both ways and shows a spotlight on targeted steps", () => {
    board();
    render(<BoardTour open onClose={vi.fn()} />);
    next();
    expect(progress()).toBe("2 of 9");
    expect(screen.getByTestId("tour-spotlight")).toBeTruthy();
    expect((screen.getByTestId("tour-back") as HTMLButtonElement).disabled).toBe(false);
    next();
    expect(progress()).toBe("4 of 9");
    back();
    expect(progress()).toBe("2 of 9");
  });

  it("ArrowRight advances and ArrowLeft goes back", () => {
    board();
    render(<BoardTour open onClose={vi.fn()} />);
    key("ArrowRight");
    expect(progress()).toBe("2 of 9");
    key("ArrowRight");
    expect(progress()).toBe("4 of 9");
    key("ArrowLeft");
    expect(progress()).toBe("2 of 9");
  });

  it("ignores arrow keys with a modifier held", () => {
    board();
    render(<BoardTour open onClose={vi.fn()} />);
    key("ArrowRight", { altKey: true });
    key("ArrowRight", { metaKey: true });
    key("ArrowRight", { ctrlKey: true });
    expect(progress()).toBe("1 of 9");
    key("ArrowRight");
    key("ArrowLeft", { ctrlKey: true });
    expect(progress()).toBe("2 of 9");
  });

  it("gives focus back on close, but not over a replay opened during the exit", async () => {
    board();
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    fixtures.push(outside);
    outside.focus();
    const { rerender } = render(<BoardTour open onClose={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByTestId("tour-next"));
    rerender(<BoardTour open={false} onClose={vi.fn()} />);
    expect(document.activeElement).toBe(outside);

    rerender(<BoardTour open onClose={vi.fn()} />);
    rerender(<BoardTour open={false} onClose={vi.fn()} />);
    rerender(<BoardTour open onClose={vi.fn()} />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.getAllByTestId("tour-card")).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByTestId("tour-next"));
  });

  it("reads Done on the last available step and closes with done", () => {
    board();
    const onClose = vi.fn();
    render(<BoardTour open onClose={onClose} />);
    for (let i = 0; i < 7; i++) next();
    expect(progress()).toBe("9 of 9");
    expect(screen.getByTestId("tour-next").textContent).toBe("Done");
    expect(onClose).not.toHaveBeenCalled();
    next();
    expect(onClose).toHaveBeenCalledWith("done");
  });

  it("reads Next before the last step", () => {
    board();
    render(<BoardTour open onClose={vi.fn()} />);
    expect(screen.getByTestId("tour-next").textContent).toBe("Next");
  });

  it("Skip tour and Escape close with skip", () => {
    board();
    const onClose = vi.fn();
    const { unmount } = render(<BoardTour open onClose={onClose} />);
    fireEvent.click(screen.getByTestId("tour-skip"));
    expect(onClose).toHaveBeenLastCalledWith("skip");
    unmount();

    const onClose2 = vi.fn();
    render(<BoardTour open onClose={onClose2} />);
    key("Escape");
    expect(onClose2).toHaveBeenCalledWith("skip");
  });

  it("clicks on the dimmed backdrop do nothing", () => {
    board();
    const onClose = vi.fn();
    render(<BoardTour open onClose={onClose} />);
    next();
    const bd = screen.getByTestId("tour-backdrop");
    fireEvent.mouseDown(bd);
    fireEvent.click(bd);
    expect(onClose).not.toHaveBeenCalled();
    expect(progress()).toBe("2 of 9");
  });

  it("moves on when the current target vanishes on resize", () => {
    const b = board();
    const onClose = vi.fn();
    render(<BoardTour open onClose={onClose} />);
    next();
    expect(progress()).toBe("2 of 9");
    b.palette.remove();
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(progress()).toBe("4 of 9");
    setRect(b.canvas, { top: 0, left: 0, width: 0, height: 0 });
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(progress()).toBe("5 of 9");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("finishes with done when no later step remains after a resize", () => {
    const b = board();
    const onClose = vi.fn();
    render(<BoardTour open onClose={onClose} />);
    for (let i = 0; i < 7; i++) next();
    expect(progress()).toBe("9 of 9");
    b.presence.remove();
    b.connection.remove();
    b.share.remove();
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(onClose).toHaveBeenCalledWith("done");
  });

  it("keeps Ctrl+Z and Delete away from the board", () => {
    board();
    const seen: string[] = [];
    const spy = (e: KeyboardEvent) => seen.push(e.key);
    window.addEventListener("keydown", spy);
    try {
      render(<BoardTour open onClose={vi.fn()} />);
      fireEvent.keyDown(screen.getByTestId("tour-next"), { key: "z", ctrlKey: true });
      fireEvent.keyDown(screen.getByTestId("tour-next"), { key: "Delete" });
      fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
      fireEvent.keyDown(document.body, { key: "Delete" });
      expect(seen).toEqual([]);
    } finally {
      window.removeEventListener("keydown", spy);
    }
  });

  it("announces each step after the first through a polite live region", () => {
    board();
    render(<BoardTour open onClose={vi.fn()} />);
    const live = screen.getByTestId("tour-live");
    expect(live.getAttribute("aria-live")).toBe("polite");
    // The dialog's label and description already announce the first step on open.
    expect(live.textContent).toBe("");
    next();
    expect(live.textContent).toContain("System components");
    expect(live.textContent).toContain("Drag components");
    expect(document.activeElement).toBe(screen.getByTestId("tour-next"));
    back();
    expect(live.textContent).toContain("Welcome to Whiplash");
  });

  it("re-measures the spotlight when a target changes size without a resize event", async () => {
    const observers: { cb: ResizeObserverCallback; els: Element[] }[] = [];
    class FakeRO {
      els: Element[] = [];
      constructor(public cb: ResizeObserverCallback) {
        observers.push(this);
      }
      observe(el: Element) {
        this.els.push(el);
      }
      unobserve() {}
      disconnect() {
        this.els = [];
      }
    }
    vi.stubGlobal("ResizeObserver", FakeRO);
    try {
      const b = board();
      render(<BoardTour open onClose={vi.fn()} />);
      for (let i = 0; i < 7; i++) next();
      expect(progress()).toBe("9 of 9");
      const spot = screen.getByTestId("tour-spotlight");
      await flushFrames();
      expect(spot.style.left).toBe(`${1060 - 6}px`);
      const watched = observers.flatMap((o) => o.els);
      expect(watched).toContain(b.connection);
      // The status pill grows ("Waking the server..." -> "Live" in reverse) and pushes presence left.
      setRect(b.presence, { top: 8, left: 970, width: 60, height: 32 });
      setRect(b.connection, { top: 8, left: 1035, width: 150, height: 32 });
      act(() => {
        for (const o of observers) if (o.els.length) o.cb([], o as unknown as ResizeObserver);
      });
      await flushFrames();
      expect(spot.style.left).toBe(`${970 - 6}px`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders nothing while closed", () => {
    board();
    render(<BoardTour open={false} onClose={vi.fn()} />);
    expect(screen.queryByTestId("tour-card")).toBeNull();
  });
});

describe("TourProvider", () => {
  let store: Map<string, string>;

  beforeEach(() => {
    vi.useFakeTimers();
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    board();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function Replay() {
    const { start, open } = useTour();
    return (
      <button type="button" data-testid="replay" data-open={String(open)} onClick={start}>
        ?
      </button>
    );
  }

  it("auto-starts 600 ms after mount on a first visit", () => {
    render(
      <TourProvider>
        <Replay />
      </TourProvider>,
    );
    act(() => vi.advanceTimersByTime(599));
    expect(screen.queryByTestId("tour-card")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByTestId("tour-card")).toBeTruthy();
    expect(progress()).toBe("1 of 9");
    expect(screen.getByTestId("replay").dataset.open).toBe("true");
  });

  it("waits for an open dialog to close before auto-starting", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    document.body.appendChild(dialog);
    fixtures.push(dialog);
    render(<TourProvider />);
    act(() => vi.advanceTimersByTime(600));
    expect(screen.queryByTestId("tour-card")).toBeNull();
    act(() => vi.advanceTimersByTime(TOUR_MODAL_RECHECK_MS * 3));
    expect(screen.queryByTestId("tour-card")).toBeNull();
    dialog.remove();
    act(() => vi.advanceTimersByTime(TOUR_MODAL_RECHECK_MS));
    expect(screen.getByTestId("tour-card")).toBeTruthy();
    expect(progress()).toBe("1 of 9");
  });

  it("stops waiting for an open dialog on unmount", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    document.body.appendChild(dialog);
    fixtures.push(dialog);
    const { unmount } = render(<TourProvider />);
    act(() => vi.advanceTimersByTime(600));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not auto-start once seen", () => {
    store.set("whiplash:tour", "done-v1");
    render(<TourProvider />);
    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.queryByTestId("tour-card")).toBeNull();
  });

  it("does not auto-start when autoStart is false", () => {
    render(<TourProvider autoStart={false} />);
    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.queryByTestId("tour-card")).toBeNull();
  });

  it("marks the tour seen on skip and replays from step 1 with start()", async () => {
    render(
      <TourProvider>
        <Replay />
      </TourProvider>,
    );
    act(() => vi.advanceTimersByTime(600));
    next();
    expect(progress()).toBe("2 of 9");
    fireEvent.click(screen.getByTestId("tour-skip"));
    expect(store.get("whiplash:tour")).toBe("done-v1");
    expect(screen.getByTestId("replay").dataset.open).toBe("false");
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(screen.queryByTestId("tour-card")).toBeNull();

    fireEvent.click(screen.getByTestId("replay"));
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(screen.getAllByTestId("tour-card")).toHaveLength(1);
    expect(progress()).toBe("1 of 9");
  });

  it("does not reopen when ? then Skip happen before the auto-start fires", async () => {
    render(
      <TourProvider>
        <Replay />
      </TourProvider>,
    );
    act(() => vi.advanceTimersByTime(100));
    fireEvent.click(screen.getByTestId("replay"));
    fireEvent.click(screen.getByTestId("tour-skip"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.queryByTestId("tour-card")).toBeNull();
    expect(screen.getByTestId("replay").dataset.open).toBe("false");
  });

  it("marks the tour seen on done", () => {
    render(<TourProvider />);
    act(() => vi.advanceTimersByTime(600));
    for (let i = 0; i < 8; i++) next();
    expect(store.get("whiplash:tour")).toBe("done-v1");
  });

  it("still opens and closes when storage throws", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    render(<TourProvider />);
    act(() => vi.advanceTimersByTime(600));
    expect(screen.getByTestId("tour-card")).toBeTruthy();
    fireEvent.click(screen.getByTestId("tour-skip"));
    expect(() => act(() => vi.advanceTimersByTime(1_000))).not.toThrow();
  });
});
