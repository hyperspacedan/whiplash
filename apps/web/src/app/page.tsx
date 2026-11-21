import { connection } from "next/server";
import { Suspense } from "react";
import { BoardClient } from "../components/editor/BoardClient";
import { EditorSkeleton } from "../components/editor/Editor";

export default async function Home() {
  // Request-time render, so WS_URL is read from the server's runtime env (never inlined at build).
  await connection();
  const wsUrl = process.env.WS_URL ?? "ws://localhost:1234";
  return (
    <Suspense fallback={<EditorSkeleton />}>
      <BoardClient wsUrl={wsUrl} />
    </Suspense>
  );
}
