/** Copy for the confirm shown before an import replaces a board other people are on; null when alone. */
export function importConfirmText(otherCount: number): string | null {
  if (otherCount <= 0) return null;
  const who = otherCount === 1 ? "1 other person" : `${otherCount} other people`;
  return `This replaces the board for everyone here (${who}). Import anyway?`;
}
