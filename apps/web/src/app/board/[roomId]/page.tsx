import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { BoardClient } from "../../../components/editor/BoardClient";
import { EditorSkeleton } from "../../../components/editor/Editor";
import { getServerDefault } from "../../../critic/serverDefault.server";
import { isValidRoomId } from "../../../sync/room";
import { DEFAULT_WS_URL, resolveWsUrl } from "../../../sync/wsUrl";

// Warn once per server process, not on every request.
let warnedInvalidWsUrl = false;
function warnInvalidWsUrl(raw: string) {
  if (warnedInvalidWsUrl) return;
  warnedInvalidWsUrl = true;
  console.warn(`WS_URL ${JSON.stringify(raw)} is not a ws:// or wss:// URL; using ${DEFAULT_WS_URL}.`);
}

export default async function BoardPage({ params }: PageProps<"/board/[roomId]">) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) notFound();
  // Request-time render, so WS_URL is read from the server's runtime env (never inlined at build).
  await connection();
  const wsUrl = resolveWsUrl(process.env.WS_URL, warnInvalidWsUrl);
  // Only the provider name and model reach the client, never a key.
  const criticServerDefault = getServerDefault(process.env);
  return (
    <Suspense fallback={<EditorSkeleton />}>
      <BoardClient roomId={roomId} wsUrl={wsUrl} criticServerDefault={criticServerDefault} />
    </Suspense>
  );
}
