import { connection } from "next/server";
import { Suspense } from "react";
import { BoardClient } from "../components/editor/BoardClient";
import { EditorSkeleton } from "../components/editor/Editor";
import { DEFAULT_WS_URL, resolveWsUrl } from "../sync/wsUrl";

// Warn once per server process, not on every request.
let warnedInvalidWsUrl = false;
function warnInvalidWsUrl(raw: string) {
  if (warnedInvalidWsUrl) return;
  warnedInvalidWsUrl = true;
  console.warn(`WS_URL ${JSON.stringify(raw)} is not a ws:// or wss:// URL; using ${DEFAULT_WS_URL}.`);
}

export default async function Home() {
  // Request-time render, so WS_URL is read from the server's runtime env (never inlined at build).
  await connection();
  const wsUrl = resolveWsUrl(process.env.WS_URL, warnInvalidWsUrl);
  return (
    <Suspense fallback={<EditorSkeleton />}>
      <BoardClient wsUrl={wsUrl} />
    </Suspense>
  );
}
