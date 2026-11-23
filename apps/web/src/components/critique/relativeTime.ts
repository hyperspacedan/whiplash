const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** "just now", "2 min ago", "3 h ago", "2 d ago". A timestamp in the future (peer clock skew) reads "just now". */
export function formatRelative(ts: number, now: number): string {
  const ago = now - ts;
  if (ago < MIN) return "just now";
  if (ago < HOUR) return `${Math.floor(ago / MIN)} min ago`;
  if (ago < DAY) return `${Math.floor(ago / HOUR)} h ago`;
  return `${Math.floor(ago / DAY)} d ago`;
}
