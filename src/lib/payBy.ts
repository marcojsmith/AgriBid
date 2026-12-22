import { sastDayIndex } from "../../convex/lib/sastDay";

/**
 * Whether a buyer is late: the South African day after the pay-by day has
 * started. A payment due today is not overdue, whatever the time. Only an
 * awaiting payment can be late; a claimed one is waiting on us.
 *
 * @param payBy - The deadline (ms)
 * @param now - The current time (ms)
 * @returns True from 00:00 SAST the day after the deadline
 */
export function isPayByOverdue(payBy: number, now: number): boolean {
  return sastDayIndex(now) > sastDayIndex(payBy);
}
