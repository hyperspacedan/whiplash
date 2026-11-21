import { describe, expect, it } from "vitest";
import { AwarenessStateSchema, readPeers } from "./awarenessState";
import { PRESENCE_COLORS } from "./identity";

const [RED, , , GREEN] = PRESENCE_COLORS;
const valid = (name: string, color: string = RED, cursor: { x: number; y: number } | null = null) => ({
  user: { name, color },
  cursor,
});

describe("AwarenessStateSchema", () => {
  it("accepts the exact shape", () => {
    expect(AwarenessStateSchema.safeParse(valid("Ada", RED, { x: 1, y: -2.5 })).success).toBe(true);
    expect(AwarenessStateSchema.safeParse(valid("Ada")).success).toBe(true);
  });

  it("rejects non-finite cursors, over-long names and a missing cursor", () => {
    expect(AwarenessStateSchema.safeParse(valid("Ada", RED, { x: Infinity, y: 0 })).success).toBe(false);
    expect(AwarenessStateSchema.safeParse(valid("Ada", RED, { x: NaN, y: 0 })).success).toBe(false);
    expect(AwarenessStateSchema.safeParse(valid("x".repeat(33))).success).toBe(false);
    expect(AwarenessStateSchema.safeParse({ user: { name: "Ada", color: RED } }).success).toBe(false);
  });
});

describe("readPeers", () => {
  it("skips invalid states and self, keeps valid peers sorted by clientId", () => {
    const states = new Map<number, unknown>([
      [9, valid("Zed", GREEN, { x: 3, y: 4 })],
      [1, { user: 5 }],
      [2, { user: { name: "", color: "#000" } }],
      [3, valid("Off palette", "#123456")],
      [4, valid("Me", RED, { x: 0, y: 0 })],
      [5, valid("Null cursor")],
      [6, {}],
      [7, null],
      [8, valid("   ")],
    ]);
    expect(readPeers(states, 4)).toEqual([
      { clientId: 5, name: "Null cursor", color: RED, cursor: null },
      { clientId: 9, name: "Zed", color: GREEN, cursor: { x: 3, y: 4 } },
    ]);
  });

  it("keeps a markup-looking name verbatim (it is rendered as text)", () => {
    const name = "<img src=x onerror=alert(1)>";
    expect(readPeers(new Map([[2, valid(name)]]), 1)).toEqual([{ clientId: 2, name, color: RED, cursor: null }]);
  });

  it("returns only the peer fields, dropping extras", () => {
    const states = new Map<number, unknown>([[2, { ...valid("Ada", RED, { x: 1, y: 2 }), extra: { evil: true } }]]);
    expect(readPeers(states, 1)).toEqual([{ clientId: 2, name: "Ada", color: RED, cursor: { x: 1, y: 2 } }]);
  });
});
