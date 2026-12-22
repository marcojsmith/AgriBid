import { useTimeReached } from "./useTimeReached";

/**
 * Hook that tracks whether an auction's scheduled startTime has arrived.
 *
 * Unlike a plain `startTime > Date.now()` check computed at render time,
 * this self-updates via a timer so a component watching a scheduled
 * auction reflects the transition to "started" without needing an
 * unrelated re-render or a manual page refresh.
 *
 * @param startTime - The auction's scheduled start timestamp in milliseconds, if any
 * @returns True once the auction has started (or has no scheduled startTime)
 */
export function useAuctionStarted(startTime?: number): boolean {
  // 0 and NaN count as "no scheduled start".
  const unscheduled = startTime === 0 || Number.isNaN(startTime);
  return useTimeReached(unscheduled ? undefined : startTime);
}
