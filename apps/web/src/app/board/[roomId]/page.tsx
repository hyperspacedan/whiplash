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
  // `raw` arrives with any credentials already masked by resolveWsUrl.
  console.warn(
    `WS_URL ${JSON.stringify(raw)} is not a bare ws:// or wss:// origin (no credentials, path, query or fragment); using ${DEFAULT_WS_URL}.`,
  );
}

let warnedUnsetWsUrl = false;
function warnUnsetWsUrl() {
  if (warnedUnsetWsUrl) return;
  warnedUnsetWsUrl = true;
  console.warn(`WS_URL is unset in production; clients will try ${DEFAULT_WS_URL}.`);
}

export default async function BoardPage({ params }: PageProps<"/board/[roomId]">) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) notFound();
  // Request-time render, so WS_URL is read from the server's runtime env (never inlined at build).
  await connection();
  if (process.env.NODE_ENV === "production" && !process.env.WS_URL?.trim()) warnUnsetWsUrl();
  const wsUrl = resolveWsUrl(process.env.WS_URL, warnInvalidWsUrl);
  const wsServerSleeps = process.env.WS_SERVER_SLEEPS === "true";
  // Only the provider name and model reach the client, never a key.
  const criticServerDefault = getServerDefault(process.env);
  return (
    <Suspense fallback={<EditorSkeleton />}>
      <BoardClient
        roomId={roomId}
        wsUrl={wsUrl}
        wsServerSleeps={wsServerSleeps}
        criticServerDefault={criticServerDefault}
      />
    </Suspense>
  );
}
