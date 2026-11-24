import { nanoid } from "nanoid";

/** Room id rule, shared with the ws-server (which closes an invalid room path with 4400). */
export const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidRoomId(s: string): boolean {
  return ROOM_ID.test(s);
}

/** A fresh random room id (nanoid's alphabet is within ROOM_ID). */
export function newRoomId(): string {
  return nanoid(10);
}

/** The editor route for a room. Callers pass a valid id (see isValidRoomId). */
export function boardPath(roomId: string): string {
  return `/board/${roomId}`;
}
