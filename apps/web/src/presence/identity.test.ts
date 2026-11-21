import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ADJECTIVES, ANIMALS, IDENTITY_KEY, PRESENCE_COLORS, loadIdentity, randomIdentity, saveName } from "./identity";

/** In-memory Storage for tests. */
function memoryStorage(seed: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(seed));
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

/** Deterministic PRNG (mulberry32). */
function seeded(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** WCAG relative luminance of `#rrggbb`. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `--name: #hex` from a CSS block. */
function token(css: string, name: string): string {
  const m = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!m) throw new Error(`token --${name} not found`);
  return m[1];
}

describe("PRESENCE_COLORS", () => {
  const css = readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");
  const darkStart = css.indexOf("@media (prefers-color-scheme: dark)");
  const light = css.slice(0, darkStart);
  const dark = css.slice(darkStart);
  const grounds = {
    "light canvas": token(light, "canvas"),
    "light background": token(light, "background"),
    "dark canvas": token(dark, "canvas"),
    "dark background": token(dark, "background"),
  };

  it("has 8 distinct lowercase hex colours", () => {
    expect(PRESENCE_COLORS).toHaveLength(8);
    expect(new Set(PRESENCE_COLORS).size).toBe(8);
    for (const c of PRESENCE_COLORS) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("reads the theme grounds from globals.css (dark ones near-black)", () => {
    expect(darkStart).toBeGreaterThan(0);
    expect(grounds["dark background"]).toBe("#0e0e10");
    expect(luminance(grounds["dark canvas"])).toBeLessThan(0.01);
    expect(luminance(grounds["light canvas"])).toBeGreaterThan(0.9);
  });

  it.each(PRESENCE_COLORS)("%s: white tag text ≥ 4.5:1, and ≥ 3:1 against both themes' grounds", (c) => {
    expect(contrast(c, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    for (const [, g] of Object.entries(grounds)) expect(contrast(c, g)).toBeGreaterThanOrEqual(3);
  });
});

describe("randomIdentity", () => {
  it("has at least 24 distinct adjectives and animals, each one capitalised word", () => {
    expect(new Set(ADJECTIVES).size).toBeGreaterThanOrEqual(24);
    expect(new Set(ANIMALS).size).toBeGreaterThanOrEqual(24);
    for (const w of [...ADJECTIVES, ...ANIMALS]) expect(w).toMatch(/^[A-Z][a-z]+$/);
  });

  it("is deterministic for a seeded rand and names '<Adjective> <Animal>'", () => {
    const a = randomIdentity(seeded(42));
    expect(randomIdentity(seeded(42))).toEqual(a);
    const [adj, animal, ...rest] = a.name.split(" ");
    expect(rest).toEqual([]);
    expect(ADJECTIVES).toContain(adj);
    expect(ANIMALS).toContain(animal);
    expect(PRESENCE_COLORS).toContain(a.color);
  });

  it("stays in range at rand's extremes", () => {
    for (const r of [0, 0.999999]) {
      const id = randomIdentity(() => r);
      expect(id.name).not.toContain("undefined");
      expect(PRESENCE_COLORS).toContain(id.color);
    }
  });
});

describe("loadIdentity", () => {
  it("generates and persists under whiplash:identity, then reads it back", () => {
    expect(IDENTITY_KEY).toBe("whiplash:identity");
    const s = memoryStorage();
    const first = loadIdentity(s);
    expect(JSON.parse(s.getItem(IDENTITY_KEY)!)).toEqual(first);
    expect(loadIdentity(s)).toEqual(first);
  });

  it.each(['{"name":5}', "not json", "null", '{"name":"Ada","color":"#123456"}', '{"name":"","color":"#dc2626"}'])(
    "regenerates on garbage %s",
    (bad) => {
      const s = memoryStorage({ [IDENTITY_KEY]: bad });
      const id = loadIdentity(s);
      expect(id.name.length).toBeGreaterThan(0);
      expect(PRESENCE_COLORS).toContain(id.color);
      expect(JSON.parse(s.getItem(IDENTITY_KEY)!)).toEqual(id);
    },
  );

  it("keeps only name and colour from a valid stored identity", () => {
    const s = memoryStorage({ [IDENTITY_KEY]: JSON.stringify({ name: "Ada", color: PRESENCE_COLORS[2], extra: 1 }) });
    expect(loadIdentity(s)).toEqual({ name: "Ada", color: PRESENCE_COLORS[2] });
  });

  it("works without storage, or when storage throws", () => {
    expect(PRESENCE_COLORS).toContain(loadIdentity(null).color);
    const throwing = memoryStorage();
    throwing.getItem = () => {
      throw new Error("SecurityError");
    };
    throwing.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(PRESENCE_COLORS).toContain(loadIdentity(throwing).color);
  });
});

describe("saveName", () => {
  const base = { name: "Calm Otter", color: PRESENCE_COLORS[0] };

  it("trims and persists", () => {
    const s = memoryStorage();
    const id = saveName(s, base, "  Ada  ");
    expect(id).toEqual({ name: "Ada", color: base.color });
    expect(loadIdentity(s)).toEqual(id);
  });

  it("keeps the old name for an empty or blank name", () => {
    expect(saveName(null, base, "").name).toBe("Calm Otter");
    expect(saveName(null, base, "   ").name).toBe("Calm Otter");
  });

  it("clamps a 40-character name to 32", () => {
    expect(saveName(null, base, "x".repeat(40)).name).toBe("x".repeat(32));
  });

  it("never splits a surrogate pair when clamping", () => {
    expect(saveName(null, base, "a".repeat(31) + "😀😀").name).toBe("a".repeat(31));
  });
});
