import type { AdminLotSummary } from "@/types/auction";

/**
 * Format time remaining until a given timestamp.
 * @param endTime - The timestamp when the lot ends
 * @returns A human-readable string representing the time remaining
 */
export function formatTimeRemaining(endTime: number): string {
  const now = Date.now();
  const diff = endTime - now;

  if (diff <= 0) return "Ended";

  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) {
    const remainingHours = hours % 24;
    return `${String(days)} day${days > 1 ? "s" : ""}, ${String(remainingHours)} hour${remainingHours !== 1 ? "s" : ""}`;
  }
  if (hours > 0) {
    const remainingMinutes = minutes % 60;
    return `${String(hours)} hour${hours > 1 ? "s" : ""}, ${String(remainingMinutes)} min`;
  }
  if (minutes > 0) {
    return `${String(minutes)} minute${minutes > 1 ? "s" : ""}`;
  }
  return `${String(seconds)} second${seconds !== 1 ? "s" : ""}`;
}

/**
 * Effective closing time for a lot: its per-lot soft-close extension when set,
 * otherwise its parent auction's end time. Replaces the superseded legacy
 * `lots.endTime` field.
 * @param lot - The lot summary.
 * @returns The effective end timestamp in milliseconds, or undefined if unknown.
 */
export function effectiveLotEndTime(lot: AdminLotSummary): number | undefined {
  return lot.extendedEndTime ?? lot.auctionEndTime;
}
