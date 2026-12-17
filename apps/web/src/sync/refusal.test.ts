import * as encoding from "lib0/encoding";
import { describe, expect, it, vi } from "vitest";
import { WebsocketProvider } from "y-websocket";
import * as Y from "yjs";
import { installRefusalHandler, MESSAGE_REFUSAL } from "./refusal";

function refusal(code: number, reason: string): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, MESSAGE_REFUSAL);
  encoding.writeVarUint(e, code);
  encoding.writeVarString(e, reason);
  return encoding.toUint8Array(e);
}

/** A socket that opens at once and records what the client does to it. */
class FakeSocket {
  static last: FakeSocket;
  binaryType = "";
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  onclose: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  close = vi.fn();
  send = vi.fn();
  constructor() {
    FakeSocket.last = this;
  }
  receive(bytes: Uint8Array) {
    this.onmessage?.({ data: bytes.slice().buffer });
  }
}

function provider(shouldReconnect?: (e: CloseEvent) => boolean) {
  const p = new WebsocketProvider("ws://x", "room", new Y.Doc(), {
    connect: false,
    disableBc: true,
    WebSocketPolyfill: FakeSocket as unknown as typeof WebSocket,
    ...(shouldReconnect ? { shouldReconnect } : {}),
  });
  installRefusalHandler(p);
  p.connect();
  const ws = FakeSocket.last;
  ws.readyState = 1;
  ws.onopen?.();
  return { p, ws };
}

describe("refusal message", () => {
  it("closes the connection as if the server's close frame had arrived", () => {
    const { p, ws } = provider();
    const closes: unknown[] = [];
    p.on("connection-close", (e) => closes.push(e));
    ws.receive(refusal(4503, "server busy"));
    expect(closes).toEqual([expect.objectContaining({ code: 4503, reason: "server busy" })]);
    expect(ws.close).toHaveBeenCalled();
    expect(p.wsconnected).toBe(false);
    p.destroy();
  });

  it("stops reconnecting for a permanent code, emitting closed", () => {
    const { p, ws } = provider();
    const closed: unknown[] = [];
    p.on("closed", (e) => closed.push(e));
    ws.receive(refusal(4403, "origin not allowed"));
    expect(closed).toEqual([{ code: 4403, reason: "origin not allowed" }]);
    expect(p.shouldConnect).toBe(false);
    p.destroy();
  });

  it("does nothing more once the socket is already replaced", () => {
    const { p, ws } = provider();
    const closes: unknown[] = [];
    p.on("connection-close", (e) => closes.push(e));
    ws.receive(refusal(4503, "server busy"));
    // A late duplicate on the old socket (e.g. the real close frame's path) is ignored.
    ws.onclose?.({ code: 4503, reason: "server busy" });
    expect(closes).toHaveLength(1);
    p.destroy();
  });
});
