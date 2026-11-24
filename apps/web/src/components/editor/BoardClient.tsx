"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { CriticConfigContext } from "../../critic/CriticConfigContext";
import type { CriticServerDefault } from "../../critic/types";
import { isValidRoomId, newRoomId } from "../../sync/room";
import { ConnectionStatusContext, useBoardDoc } from "../../sync/useBoardDoc";
import { ToastProvider, useToast } from "../ui/ToastContext";
import { BoardProvider } from "./BoardContext";
import { Editor, EditorSkeleton } from "./Editor";

/** The synced editor for one room; shows the shell skeleton until the doc exists. */
function RoomBody({ roomId, wsUrl }: { roomId: string; wsUrl: string }) {
  const show = useToast();
  const onNotice = useCallback((text: string) => show("error", text), [show]);
  const { doc, provider, status } = useBoardDoc(roomId, wsUrl, onNotice);
  if (!doc) return <EditorSkeleton />;
  return (
    <ConnectionStatusContext.Provider value={status}>
      <BoardProvider doc={doc} provider={provider}>
        <Editor />
      </BoardProvider>
    </ConnectionStatusContext.Provider>
  );
}

/** The toast host sits above the doc so sync notices work before the editor mounts. */
function Room({ roomId, wsUrl }: { roomId: string; wsUrl: string }) {
  return (
    <ToastProvider>
      <RoomBody roomId={roomId} wsUrl={wsUrl} />
    </ToastProvider>
  );
}

/** Routes `/?room=<id>`: a missing or invalid room is replaced by a fresh random one. */
export function BoardClient({
  wsUrl,
  criticServerDefault,
}: {
  wsUrl: string;
  criticServerDefault: CriticServerDefault | null;
}) {
  const router = useRouter();
  const room = useSearchParams().get("room");
  const valid = room !== null && isValidRoomId(room);
  // Single-shot per invalid URL: StrictMode re-runs effects, which would replace with two different rooms.
  const redirecting = useRef(false);

  useEffect(() => {
    if (valid) {
      redirecting.current = false;
      return;
    }
    if (redirecting.current) return;
    redirecting.current = true;
    router.replace(`/?room=${newRoomId()}`);
  }, [valid, router]);

  const provider = criticServerDefault?.provider;
  const model = criticServerDefault?.model;
  const criticConfig = useMemo(
    () => ({ serverDefault: provider !== undefined && model !== undefined ? { provider, model } : null }),
    [provider, model],
  );

  if (!valid) return <EditorSkeleton />;
  return (
    <CriticConfigContext.Provider value={criticConfig}>
      <Room key={room} roomId={room} wsUrl={wsUrl} />
    </CriticConfigContext.Provider>
  );
}
