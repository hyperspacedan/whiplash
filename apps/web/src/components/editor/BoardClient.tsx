"use client";

import { useCallback, useMemo } from "react";
import { CriticConfigContext } from "../../critic/CriticConfigContext";
import type { CriticServerDefault } from "../../critic/types";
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

/** The synced editor for one room (the route has already validated the id). */
export function BoardClient({
  roomId,
  wsUrl,
  criticServerDefault,
}: {
  roomId: string;
  wsUrl: string;
  criticServerDefault: CriticServerDefault | null;
}) {
  const provider = criticServerDefault?.provider;
  const model = criticServerDefault?.model;
  const criticConfig = useMemo(
    () => ({ serverDefault: provider !== undefined && model !== undefined ? { provider, model } : null }),
    [provider, model],
  );

  return (
    <CriticConfigContext.Provider value={criticConfig}>
      <Room key={roomId} roomId={roomId} wsUrl={wsUrl} />
    </CriticConfigContext.Provider>
  );
}
