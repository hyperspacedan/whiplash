import * as decoding from "lib0/decoding";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { encodeRefusal, messageRefusal } from "./protocol.js";
import { CLOSE_GOING_AWAY, CLOSE_ORIGIN_NOT_ALLOWED, createWsServer } from "./server.js";

type WsServer = Awaited<ReturnType<typeof createWsServer>>;
const servers = new Set<WsServer>();

afterEach(async () => {
  await Promise.all([...servers].map((s) => s.close({ fast: true })));
  servers.clear();
});

async function start(): Promise<WsServer> {
  const server = await createWsServer({
    port: 0,
    log: () => {},
    env: {},
    allowedOrigins: ["https://ok.example"],
  });
  servers.add(server);
  return server;
}

type Seen = { messages: Uint8Array[]; close: number };

function watch(ws: WebSocket): Promise<Seen> {
  const messages: Uint8Array[] = [];
  ws.on("error", () => {});
  ws.on("message", (d) => messages.push(new Uint8Array(d as Buffer)));
  return new Promise((resolve) => ws.once("close", (close) => resolve({ messages, close })));
}

function readRefusal(bytes: Uint8Array): { type: number; code: number; reason: string } {
  const d = decoding.createDecoder(bytes);
  return { type: decoding.readVarUint(d), code: decoding.readVarUint(d), reason: decoding.readVarString(d) };
}

describe("refusal message", () => {
  it("encodes the type, code and reason", () => {
    expect(readRefusal(encodeRefusal(4403, "origin not allowed"))).toEqual({
      type: messageRefusal,
      code: 4403,
      reason: "origin not allowed",
    });
  });

  it("precedes the close of a refused connection, carrying the same code", async () => {
    const server = await start();
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/room-1`, {
      headers: { Origin: "https://evil.example" },
    });
    const seen = await watch(ws);
    expect(seen.close).toBe(CLOSE_ORIGIN_NOT_ALLOWED);
    expect(seen.messages.map(readRefusal)).toEqual([
      { type: messageRefusal, code: CLOSE_ORIGIN_NOT_ALLOWED, reason: "origin not allowed" },
    ]);
  });

  it("is sent to connected clients when the server shuts down", async () => {
    const server = await start();
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/room-1`, {
      headers: { Origin: "https://ok.example" },
    });
    const seen = watch(ws);
    await new Promise((r) => ws.once("message", r));
    servers.delete(server);
    await server.close();
    const { messages, close } = await seen;
    expect(close).toBe(CLOSE_GOING_AWAY);
    expect(readRefusal(messages[messages.length - 1])).toEqual({
      type: messageRefusal,
      code: CLOSE_GOING_AWAY,
      reason: "server shutting down",
    });
  });
});
