/** The server closes a socket with this code when a board outgrows its size cap. */
const CLOSE_ROOM_TOO_LARGE = 4413;

/** The toast to show for a server close code, or null when the user needs no message. */
export function closeNotice(code: number): string | null {
  if (code === CLOSE_ROOM_TOO_LARGE) {
    return "This board is too large to sync (limit 4 MiB). Export it, trim it, and import it into a new board.";
  }
  return null;
}
