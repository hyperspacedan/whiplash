import { describe, expect, it } from "vitest";
import { healthUrlFor } from "./prewarm";

describe("healthUrlFor", () => {
  it("maps wss: to https: and adds /health", () => {
    expect(healthUrlFor("wss://h.onrender.com")).toBe("https://h.onrender.com/health");
  });

  it("maps ws: to http: and keeps the port", () => {
    expect(healthUrlFor("ws://localhost:1337")).toBe("http://localhost:1337/health");
  });
});
