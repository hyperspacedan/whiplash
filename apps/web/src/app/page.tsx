import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Landing } from "../components/landing/Landing";
import { boardPath, isValidRoomId } from "../sync/room";
import { resolveWsUrl } from "../sync/wsUrl";

export default async function Home({ searchParams }: PageProps<"/">) {
  // Legacy `/?room=<id>` links: a valid id goes to its board, anything else to the landing.
  const { room } = await searchParams;
  if (room !== undefined) {
    redirect(typeof room === "string" && isValidRoomId(room) ? boardPath(room) : "/");
  }
  // Request-time render, so the env is read from the server's runtime (never inlined at build).
  await connection();
  // A ws-server that sleeps when idle is woken from here, while the visitor reads the page.
  const prewarmWsUrl = process.env.WS_SERVER_SLEEPS === "true" ? resolveWsUrl(process.env.WS_URL) : null;
  return <Landing prewarmWsUrl={prewarmWsUrl} />;
}
