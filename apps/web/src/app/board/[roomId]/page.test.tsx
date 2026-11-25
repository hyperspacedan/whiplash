import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("notFound"); } }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("../../../components/editor/BoardClient", () => ({ BoardClient: () => null }));
vi.mock("../../../components/editor/Editor", () => ({ EditorSkeleton: () => null }));
vi.mock("../../../critic/serverDefault.server", () => ({ getServerDefault: () => null }));

const render = async (env: Record<string, string | undefined>, times = 1) => {
  vi.resetModules(); // fresh once-per-process warn flags
  const { default: BoardPage } = await import("./page");
  // Stub after the import: React's JSX runtime picks dev/prod at load time.
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
  for (let i = 0; i < times; i++) await BoardPage({ params: Promise.resolve({ roomId: "room-abc" }) } as never);
};

describe("board page WS_URL warnings", () => {
  let warn: MockInstance<typeof console.warn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("warns once in production when WS_URL is unset", async () => {
    await render({ NODE_ENV: "production", WS_URL: "" }, 2);
    const unset = warn.mock.calls.filter((c) => String(c[0]).includes("WS_URL is unset"));
    expect(unset).toHaveLength(1);
  });

  it("does not warn about an unset WS_URL outside production", async () => {
    await render({ NODE_ENV: "development", WS_URL: "" });
    expect(warn).not.toHaveBeenCalled();
  });

  it("never prints credentials from an invalid WS_URL", async () => {
    await render({ NODE_ENV: "production", WS_URL: "wss://user:secretpw@h" });
    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(" ")).not.toContain("secretpw");
  });
});
