import { afterEach, describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import { ROOM_ID, handleMessage, parseRoomFromPath } from "./protocol.js";
import { Room } from "./rooms.js";

describe("parseRoomFromPath", () => {
  it("accepts a single valid segment", () => {
    expect(parseRoomFromPath("/abc")).toBe("abc");
    expect(parseRoomFromPath("/A-b_9")).toBe("A-b_9");
    expect(parseRoomFromPath("/" + "x".repeat(64))).toBe("x".repeat(64));
  });

  it.each(["/", "", "/a/b", "/bad id", "/bad%20id", "/" + "x".repeat(65)])(
    "rejects %j",
    (path) => {
      expect(parseRoomFromPath(path)).toBeNull();
    },
  );

  it("exposes the room id pattern", () => {
    expect(ROOM_ID.source).toBe("^[A-Za-z0-9_-]{1,64}$");
  });
});

describe("handleMessage", () => {
  let room: Room | null = null;

  afterEach(() => {
    room?.destroy();
    room = null;
  });

  it("throws on an unknown message type", () => {
    room = new Room("t");
    const conn = {} as WebSocket;
    expect(() => handleMessage(room!, conn, new Uint8Array([9]))).toThrow();
  });

  it("throws on a truncated message", () => {
    room = new Room("t");
    const conn = {} as WebSocket;
    // messageSync, then sync step 1 with a missing state-vector payload
    expect(() => handleMessage(room!, conn, new Uint8Array([0, 0]))).toThrow();
  });
});
