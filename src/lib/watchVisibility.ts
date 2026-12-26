/**
 * Whether a grid card shows its watch heart at the current time.
 * @param lot - Card status and close time
 * @param lot.status - Lot status
 * @param lot.effectiveEndTime - Effective close time
 * @param now - Current time in milliseconds
 * @returns True for an open card
 */
export function isWatchVisible(
  lot: { status?: string; effectiveEndTime: number },
  now: number
): boolean {
  return (
    (lot.status === undefined || lot.status === "assigned") &&
    lot.effectiveEndTime > now
  );
}
