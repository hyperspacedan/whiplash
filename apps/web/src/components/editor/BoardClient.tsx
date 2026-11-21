"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { isValidRoomId, newRoomId } from "../../sync/room";
import { ConnectionStatusContext, useBoardDoc } from "../../sync/useBoardDoc";
import { BoardProvider } from "./BoardContext";
import { Editor, EditorSkeleton } from "./Editor";

/** The synced editor for one room; shows the shell skeleton until the doc exists. */
function Room({ roomId, wsUrl }: { roomId: string; wsUrl: string }) {
  const { doc, provider, status } = useBoardDoc(roomId, wsUrl);
  if (!doc) return <EditorSkeleton />;
  return (
    <ConnectionStatusContext.Provider value={status}>
      <BoardProvider doc={doc} provider={provider}>
        <Editor />
      </BoardProvider>
    </ConnectionStatusContext.Provider>
  );
}

/** Routes `/?room=<id>`: a missing or invalid room is replaced by a fresh random one. */
export function BoardClient({ wsUrl }: { wsUrl: string }) {
  const router = useRouter();
  const room = useSearchParams().get("room");
  const valid = room !== null && isValidRoomId(room);

  useEffect(() => {
    if (!valid) router.replace(`/?room=${newRoomId()}`);
  }, [valid, router]);

  if (!valid) return <EditorSkeleton />;
  return <Room key={room} roomId={room} wsUrl={wsUrl} />;
}
