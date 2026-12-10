/**
 * South African calendar boundaries for the admin dashboard: the SAST day and
 * month, and the "month to date against the same cutoff last month" periods.
 * Pure, so the boundaries are tested without a database.
 */

import { DAY_MS, sastDayIndex } from "./sastDay";

/** South Africa Standard Time is UTC+2 all year (no daylight saving). */
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/** A span of time, both ends included. */
export interface Period {
  /** First instant, epoch ms. */
  from: number;
  /** Last instant, epoch ms. */
  to: number;
}

/**
 * The first instant of the SAST day (00:00 SAST).
 *
 * @param ms - Any instant
 * @returns Epoch ms
 */
export function sastDayStart(ms: number): number {
  return sastDayIndex(ms) * DAY_MS - SAST_OFFSET_MS;
}

/**
 * The last instant of the SAST day (23:59:59.999 SAST).
 *
 * @param ms - Any instant
 * @returns Epoch ms
 */
export function sastDayEnd(ms: number): number {
  return sastDayStart(ms) + DAY_MS - 1;
}

/**
 * The first instant of the SAST month (00:00 SAST on the 1st).
 *
 * @param ms - Any instant
 * @returns Epoch ms
 */
export function sastMonthStart(ms: number): number {
  const local = new Date(ms + SAST_OFFSET_MS);
  return (
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - SAST_OFFSET_MS
  );
}

/**
 * This month so far and last month up to the same point: the same day and time
 * of day, or the end of last month when it is shorter (31 March against
 * February).
 *
 * @param now - The clock (ms)
 * @returns The two periods
 */
export function comparisonPeriods(now: number): {
  current: Period;
  previous: Period;
} {
  const currentStart = sastMonthStart(now);
  const local = new Date(currentStart + SAST_OFFSET_MS);
  const previousStart =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1) -
    SAST_OFFSET_MS;
  return {
    current: { from: currentStart, to: now },
    previous: {
      from: previousStart,
      to: Math.min(previousStart + (now - currentStart), currentStart - 1),
    },
  };
}
