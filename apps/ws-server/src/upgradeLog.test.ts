import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createWsServer } from "./server.js";

type WsServer = Awaited<ReturnType<typeof createWsServer>>;
const servers = new Set<WsServer>();

afterEach(async () => {
  await Promise.all([...servers].map((s) => s.close({ fast: true })));
  servers.clear();
});

async function start(env: NodeJS.ProcessEnv): Promise<{ server: WsServer; lines: string[] }> {
  const lines: string[] = [];
  const server = await createWsServer({
    port: 0,
    log: (line) => lines.push(line),
    env,
    allowedOrigins: ["https://ok.example"],
  });
  servers.add(server);
  return { server, lines };
}

/** Opens a socket and resolves on its first message or its close. */
function visit(port: number, path: string, origin: string): Promise<void> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: { Origin: origin } });
    ws.on("error", () => {});
    ws.once("message", () => {
      ws.terminate();
      resolve();
    });
    ws.once("close", () => resolve());
  });
}

describe("WS_LOG_UPGRADES", () => {
  it("logs each upgrade's room, origin verdict and handshake, never the client address", async () => {
    const { server, lines } = await start({ WS_LOG_UPGRADES: "1", TRUSTED_IP_HEADER: "x-ip" });
    await visit(server.port, "/room-1", "https://ok.example");
    await visit(server.port, "/a/b", "https://evil.example");
    const upgrades = lines.filter((l) => l.includes("upgrade"));
    expect(upgrades).toEqual([
      "ws-server: upgrade received: room room-1, origin allowed",
      "ws-server: upgrade completed: room room-1",
      'ws-server: upgrade received: room (invalid), origin rejected ("https://evil.example")',
      "ws-server: upgrade completed: room (invalid)",
    ]);
    expect(upgrades.join("\n")).not.toContain("127.0.0.1");
  });

  it("logs nothing about upgrades when unset", async () => {
    const { server, lines } = await start({});
    await visit(server.port, "/room-1", "https://ok.example");
    expect(lines.filter((l) => l.includes("upgrade"))).toEqual([]);
  });
});
