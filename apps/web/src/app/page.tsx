import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Landing } from "../components/landing/Landing";
import { boardPath, isValidRoomId } from "../sync/room";
import { prewarmWsUrl } from "../sync/prewarm";

export default async function Home({ searchParams }: PageProps<"/">) {
  // Legacy `/?room=<id>` links: a valid id goes to its board, anything else to the landing.
  const { room } = await searchParams;
  if (room !== undefined) {
    redirect(typeof room === "string" && isValidRoomId(room) ? boardPath(room) : "/");
  }
  // Request-time render, so the env is read from the server's runtime (never inlined at build).
  await connection();
  // A ws-server that sleeps when idle is woken from here, while the visitor reads the page.
  const wsUrl = prewarmWsUrl({ WS_SERVER_SLEEPS: process.env.WS_SERVER_SLEEPS, WS_URL: process.env.WS_URL });
  return <Landing prewarmWsUrl={wsUrl} />;
}
