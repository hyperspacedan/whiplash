"use client";

import { useRouter } from "next/navigation";
import { boardPath, newRoomId } from "../../sync/room";

const STYLE =
  "inline-flex h-10 items-center rounded-md bg-brand px-5 text-sm font-semibold text-white shadow-sm transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand dark:text-zinc-950";

/** Opens a fresh, empty board. */
export function NewBoardButton() {
  const router = useRouter();
  return (
    <button type="button" className={STYLE} onClick={() => router.push(boardPath(newRoomId()))}>
      New board
    </button>
  );
}
