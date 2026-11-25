const NOTICES: Record<number, string> = {
  4403: "This site isn't allowed to connect to the collaboration server.",
  4413: "This board is too large to sync (limit 4 MiB). Export it, trim it, and import it into a new board.",
  4429: "You're sending changes too fast; reconnecting shortly.",
  4430: "Too many open connections from your network. Close some tabs and reload.",
  4503: "The server is busy. Trying again…",
};

/** The toast to show for a server close code, or null when the user needs no message. */
export function closeNotice(code: number): string | null {
  return NOTICES[code] ?? null;
}
