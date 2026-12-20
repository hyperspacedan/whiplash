// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { TOUR_STEPS } from "./steps";
import { isStepAvailable, placeCard, resolveTarget, stepFrom, type Rect } from "./geometry";

const step = (id: string) => TOUR_STEPS.find((s) => s.id === id)!;

function add(id: string, r: Rect) {
  const el = document.createElement("div");
  el.setAttribute("data-tour", id);
  el.getBoundingClientRect = () =>
    ({ ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON() {} }) as DOMRect;
  document.body.appendChild(el);
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("TOUR_STEPS", () => {
  it("has the nine steps in order, no banned wording", () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual([
      "welcome", "palette", "custom", "canvas", "inspector", "run-critique", "critique-panel", "settings", "share",
    ]);
    for (const s of TOUR_STEPS) expect(`${s.title} ${s.body}`).not.toMatch(/free tier/i);
  });
});

describe("resolveTarget", () => {
  const sec = { top: 100, left: 0, width: 240, height: 80 };
  const btn = { top: 5, left: 300, width: 120, height: 30 };
  it("uses custom-section when visible", () => {
    add("custom-section", sec);
    add("custom-button", btn);
    expect(resolveTarget(step("custom"))).toEqual(sec);
  });
  it("falls back when section absent", () => {
    add("custom-button", btn);
    expect(resolveTarget(step("custom"))).toEqual(btn);
  });
  it("falls back when section is 0x0", () => {
    add("custom-section", { top: 0, left: 0, width: 0, height: 0 });
    add("custom-button", btn);
    expect(resolveTarget(step("custom"))).toEqual(btn);
  });
  it("unions share targets", () => {
    add("presence", { top: 10, left: 500, width: 60, height: 32 });
    add("connection", { top: 12, left: 570, width: 80, height: 28 });
    add("share", { top: 10, left: 660, width: 70, height: 32 });
    expect(resolveTarget(step("share"))).toEqual({ top: 10, left: 500, width: 230, height: 32 });
  });
  it("unions the rest when share missing", () => {
    add("presence", { top: 10, left: 500, width: 60, height: 32 });
    add("connection", { top: 12, left: 570, width: 80, height: 28 });
    expect(resolveTarget(step("share"))).toEqual({ top: 10, left: 500, width: 150, height: 32 });
  });
  it("skips a target that is fully off-screen and uses the fallback", () => {
    add("custom-section", { top: 100, left: window.innerWidth + 10, width: 240, height: 80 });
    add("custom-button", btn);
    expect(resolveTarget(step("custom"))).toEqual(btn);
    expect(isStepAvailable(step("custom"))).toBe(true);
  });
  it("treats a step whose only target is off-screen as unavailable", () => {
    add("palette", { top: window.innerHeight + 5, left: 0, width: 240, height: 600 });
    expect(resolveTarget(step("palette"))).toBeNull();
    expect(isStepAvailable(step("palette"))).toBe(false);
  });
  it("clips a partly off-screen target to the viewport", () => {
    const w = window.innerWidth;
    add("palette", { top: -20, left: w - 100, width: 240, height: 120 });
    expect(resolveTarget(step("palette"))).toEqual({ top: 0, left: w - 100, width: 100, height: 100 });
  });
  it("unions only the clipped, visible share targets", () => {
    const w = window.innerWidth;
    add("presence", { top: 10, left: w - 150, width: 60, height: 32 });
    add("connection", { top: 12, left: w - 80, width: 120, height: 28 });
    add("share", { top: 10, left: w + 50, width: 70, height: 32 });
    expect(resolveTarget(step("share"))).toEqual({ top: 10, left: w - 150, width: 150, height: 32 });
  });
  it("welcome has no target and is available", () => {
    expect(resolveTarget(step("welcome"))).toBeNull();
    expect(isStepAvailable(step("welcome"))).toBe(true);
    expect(isStepAvailable(step("palette"))).toBe(false);
  });
});

describe("stepFrom", () => {
  it("finds next/previous available", () => {
    const a = (i: number) => i !== 1 && i !== 2;
    expect(stepFrom(0, 1, a, 9)).toBe(3);
    expect(stepFrom(3, -1, a, 9)).toBe(0);
    expect(stepFrom(8, 1, () => true, 9)).toBeNull();
    expect(stepFrom(-1, 1, () => true, 9)).toBe(0);
  });
});

describe("placeCard", () => {
  const card = { width: 320, height: 180 };
  const vp = { width: 1280, height: 800 };
  it("centres without target", () => {
    expect(placeCard(null, card, vp)).toEqual({ side: "center", left: 480, top: 310 });
  });
  it("right of a left palette", () => {
    const p = placeCard({ top: 100, left: 0, width: 240, height: 600 }, card, vp);
    expect(p.side).toBe("right");
    expect(p.left).toBe(252);
    expect(p.top).toBeGreaterThanOrEqual(12);
    expect(p.top + 180).toBeLessThanOrEqual(788);
  });
  it("left of a right panel", () => {
    const p = placeCard({ top: 60, left: 1000, width: 288, height: 700 }, card, vp);
    expect(p.side).toBe("left");
    expect(p.left).toBe(1000 - 12 - 320);
  });
  it("stays inside viewport for top-right button", () => {
    const p = placeCard({ top: 8, left: 1100, width: 40, height: 32 }, card, vp);
    expect(p.left).toBeGreaterThanOrEqual(12);
    expect(p.left + 320).toBeLessThanOrEqual(1268);
    expect(p.top).toBeGreaterThanOrEqual(12);
    expect(p.top + 180).toBeLessThanOrEqual(788);
  });
  it("centres for a full-viewport target", () => {
    expect(placeCard({ top: 0, left: 0, width: 1280, height: 800 }, card, vp).side).toBe("center");
  });
  it("clamps in a small viewport", () => {
    const p = placeCard({ top: 100, left: 100, width: 100, height: 50 }, card, { width: 400, height: 300 });
    expect(p.left).toBeGreaterThanOrEqual(12);
    expect(p.top).toBeGreaterThanOrEqual(12);
  });
  it("clamps to near margin when viewport smaller than card", () => {
    const p = placeCard(null, card, { width: 200, height: 100 });
    expect(p.left).toBe(12);
    expect(p.top).toBe(12);
  });
});
