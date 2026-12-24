/**
 * South African calendar days (UTC+2 all year, no daylight saving). Pure,
 * with no Convex runtime imports, so the "Mark paid" mutation and `src/`
 * (the date input, the overdue pill) read days the same way (ADR 0023).
 */

/** South African time is this far ahead of UTC. */
export const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;
/** One day in ms. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The South African calendar day of an instant, as a day number.
 *
 * @param ms - Epoch ms
 * @returns Whole days since the epoch, in SAST
 */
export function sastDayIndex(ms: number): number {
  return Math.floor((ms + SAST_OFFSET_MS) / DAY_MS);
}

/**
 * Whether a buyer's payment is late: the South African day after the pay-by
 * day has started. A payment due today is not overdue, whatever the time. One
 * rule for buyer and admin screens; only an awaiting payment can be late.
 *
 * @param payBy - The deadline (ms)
 * @param now - The current time (ms)
 * @returns True from 00:00 SAST the day after the deadline
 */
export function isPayByOverdue(payBy: number, now: number): boolean {
  return sastDayIndex(now) > sastDayIndex(payBy);
}

/**
 * The instant the current South African day started.
 *
 * @param now - The current time (ms)
 * @returns Epoch ms of 00:00 SAST today
 */
export function startOfSastDay(now: number): number {
  return sastDayIndex(now) * DAY_MS - SAST_OFFSET_MS;
}

/**
 * The South African date of an instant, for a date input: "2026-12-02".
 *
 * @param ms - Epoch ms
 * @returns "YYYY-MM-DD"
 */
export function sastDateKey(ms: number): string {
  return new Date(ms + SAST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Reads a South African date ("2026-12-02") as the instant that day starts
 * (00:00 SAST).
 *
 * @param value - "YYYY-MM-DD"
 * @returns Epoch ms, or null when it is not a real date in that form
 */
export function parseSastDateKey(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number) as [number, number, number];
  const utc = Date.UTC(y, mo - 1, d);
  const back = new Date(utc);
  if (
    back.getUTCFullYear() !== y ||
    back.getUTCMonth() !== mo - 1 ||
    back.getUTCDate() !== d
  ) {
    return null;
  }
  return utc - SAST_OFFSET_MS;
}

/**
 * Where a transfer dated `paidOn` falls against the payout's window: no
 * earlier than the SAST day of the buyer's confirmation, no later than today
 * (SAST).
 *
 * @param paidOn - "YYYY-MM-DD"
 * @param confirmedAt - When the buyer's payment was confirmed (ms)
 * @param now - The clock (ms)
 * @returns "invalid", "future", "before" or "ok"
 */
export function checkPaidOn(
  paidOn: string,
  confirmedAt: number,
  now: number
): "invalid" | "future" | "before" | "ok" {
  if (parseSastDateKey(paidOn) === null) return "invalid";
  if (paidOn > sastDateKey(now)) return "future";
  if (paidOn < sastDateKey(confirmedAt)) return "before";
  return "ok";
}

/**
 * The instant stored for a transfer dated `paidOn`: midday SAST on that day,
 * kept between the buyer's confirmation and now, so it always reads back as
 * the chosen day. Call after {@link checkPaidOn} says "ok".
 *
 * @param paidOn - "YYYY-MM-DD", already checked
 * @param confirmedAt - When the buyer's payment was confirmed (ms)
 * @param now - The clock (ms)
 * @returns Epoch ms
 */
export function paidAtForDate(
  paidOn: string,
  confirmedAt: number,
  now: number
): number {
  const start = parseSastDateKey(paidOn) ?? now;
  return Math.min(Math.max(start + DAY_MS / 2, confirmedAt), now);
}
