import { redirect } from "next/navigation";
import { Landing } from "../components/landing/Landing";
import { boardPath, isValidRoomId } from "../sync/room";

export default async function Home({ searchParams }: PageProps<"/">) {
  // Legacy `/?room=<id>` links: a valid id goes to its board, anything else to the landing.
  const { room } = await searchParams;
  if (room !== undefined) {
    redirect(typeof room === "string" && isValidRoomId(room) ? boardPath(room) : "/");
  }
  return <Landing />;
}
