import { describe, expect, it } from "vitest";
import { healthUrlFor, prewarmWsUrl } from "./prewarm";

describe("healthUrlFor", () => {
  it("maps wss: to https: and adds /health", () => {
    expect(healthUrlFor("wss://h.onrender.com")).toBe("https://h.onrender.com/health");
  });

  it("maps ws: to http: and keeps the port", () => {
    expect(healthUrlFor("ws://localhost:1337")).toBe("http://localhost:1337/health");
  });
});

describe("prewarmWsUrl", () => {
  it("is the ws-server URL for a server that sleeps", () => {
    expect(prewarmWsUrl({ WS_SERVER_SLEEPS: "true", WS_URL: "wss://h.onrender.com/" })).toBe(
      "wss://h.onrender.com",
    );
  });

  it("is null for a server that doesn't sleep", () => {
    expect(prewarmWsUrl({ WS_URL: "wss://h.onrender.com" })).toBeNull();
  });

  it.each([undefined, "", "  ", "not a url", "wss://user:pw@h"])(
    "is null when WS_URL is unset or invalid (%j), so browsers never fetch localhost",
    (raw) => {
      expect(prewarmWsUrl({ WS_SERVER_SLEEPS: "true", WS_URL: raw })).toBeNull();
    },
  );
});
