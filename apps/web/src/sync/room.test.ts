import { describe, expect, it } from "vitest";
import { ROOM_ID, boardPath, isValidRoomId, newRoomId } from "./room";

describe("room ids", () => {
  it("uses the shared room id regex", () => {
    expect(ROOM_ID.source).toBe("^[A-Za-z0-9_-]{1,64}$");
  });

  it.each(["abc", "A-b_9", "e2e-x1", "a".repeat(64)])("accepts %s", (id) => {
    expect(isValidRoomId(id)).toBe(true);
  });

  it.each(["", "bad id", "bad%20id", "a/b", "ü", "a".repeat(65)])("rejects %j", (id) => {
    expect(isValidRoomId(id)).toBe(false);
  });

  it("newRoomId returns a valid 10-char id, fresh each call", () => {
    const a = newRoomId();
    expect(a).toHaveLength(10);
    expect(ROOM_ID.test(a)).toBe(true);
    expect(newRoomId()).not.toBe(a);
  });
});

describe("boardPath", () => {
  it("maps a room id to its editor route", () => {
    expect(boardPath("abc_DEF-1")).toBe("/board/abc_DEF-1");
  });
});
