import { URGENT_MS } from "./auction-badges";
import { formatSastDay } from "./dates";

const HOUR_MS = 60 * 60 * 1000;
const TEN_MIN_MS = URGENT_MS;
/** Further away than this, a closing time reads better as a date. */
const DATE_BEYOND_MS = 7 * 24 * HOUR_MS;

/** Visual tone of a countdown. */
export type CountdownTone = "neutral" | "warn" | "urgent";

/**
 * Chooses the countdown tone: neutral, amber under 1 hour, red under 10 minutes.
 *
 * @param remainingMs - Milliseconds left (must be above 0 to be coloured)
 * @returns The tone
 */
export function countdownTone(remainingMs: number): CountdownTone {
  if (remainingMs <= 0) return "neutral";
  if (remainingMs < TEN_MIN_MS) return "urgent";
  if (remainingMs < HOUR_MS) return "warn";
  return "neutral";
}

/**
 * Formats remaining milliseconds compactly. Seconds only appear in the final
 * 10 minutes (`1m 52s`); from 10 minutes to one hour it shows minutes
 * (`42m`); from one hour it shows the two largest units (`23h 38m`, `5d 23h`),
 * because seconds are noise on a long countdown.
 *
 * @param remainingMs - Milliseconds left (above 0)
 * @returns The compact duration text
 */
export function formatRemaining(remainingMs: number): string {
  const totalSeconds = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${String(days)}d ${String(hours)}h`;
  if (hours > 0) return `${String(hours)}h ${String(minutes)}m`;
  if (remainingMs >= TEN_MIN_MS) return `${String(minutes)}m`;
  return `${String(minutes)}m ${String(seconds)}s`;
}

/**
 * The relative closing line: `Closes in 2d 3h`. Pair it with the absolute
 * time (`formatSastDate`) as secondary text.
 *
 * @param remainingMs - Milliseconds left
 * @returns `Closes in {time}`, or `Closed` once the time has passed
 */
export function formatClosesIn(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return "Closed";
  return `Closes in ${formatRemaining(remainingMs)}`;
}

/**
 * When something closes, as Home says it: more than 7 days away as its South
 * African date ("Closes 28 Mar", with the year when it is not this one),
 * nearer than that as the countdown.
 *
 * @param endTime - When it closes (ms)
 * @param now - Current time (ms)
 * @returns The line
 */
export function formatClosing(endTime: number, now: number): string {
  const remaining = endTime - now;
  if (!(remaining > DATE_BEYOND_MS)) return formatClosesIn(remaining);
  const day = formatSastDay(endTime);
  const year = ` ${formatSastDay(now).slice(-4)}`;
  return `Closes ${day.endsWith(year) ? day.slice(0, -year.length) : day}`;
}
