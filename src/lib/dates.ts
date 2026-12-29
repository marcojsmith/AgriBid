const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/**
 * Formats a timestamp as an absolute South African time: `Tue 25 Nov, 11:00`.
 *
 * South Africa (Africa/Johannesburg) is UTC+2 all year with no daylight
 * saving, so the conversion is a fixed offset. That keeps the output
 * identical on every platform and ICU build. No seconds and no "SAST" suffix
 * are shown: everything on AgriBid is South African time.
 *
 * @param timestamp - Milliseconds since the Unix epoch
 * @returns The formatted string, or an empty string for a non-finite input
 */
export function formatSastDate(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return "";
  const d = new Date(timestamp + SAST_OFFSET_MS);
  const weekday = WEEKDAYS[d.getUTCDay()] ?? "";
  const month = MONTHS[d.getUTCMonth()] ?? "";
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${weekday} ${String(d.getUTCDate())} ${month}, ${hh}:${mm}`;
}

/**
 * Formats a timestamp as a South African calendar date with no time: `21 Nov 2026`.
 *
 * Uses the same fixed UTC+2 offset as {@link formatSastDate}.
 *
 * @param timestamp - Milliseconds since the Unix epoch
 * @returns The formatted string, or an empty string for a non-finite input
 */
export function formatSastDay(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return "";
  const d = new Date(timestamp + SAST_OFFSET_MS);
  const month = MONTHS[d.getUTCMonth()] ?? "";
  return `${String(d.getUTCDate())} ${month} ${String(d.getUTCFullYear())}`;
}

const LONG_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/**
 * Formats a timestamp as a full South African date, as on a tax invoice:
 * `3 December 2026`.
 *
 * @param timestamp - Milliseconds since the Unix epoch
 * @returns The formatted string, or an empty string for a non-finite input
 */
export function formatSastLongDay(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return "";
  const d = new Date(timestamp + SAST_OFFSET_MS);
  const month = LONG_MONTHS[d.getUTCMonth()] ?? "";
  return `${String(d.getUTCDate())} ${month} ${String(d.getUTCFullYear())}`;
}

/**
 * Formats a timestamp as a South African day and month: `3 Dec`.
 *
 * @param timestamp - Milliseconds since the Unix epoch
 * @returns The formatted string, or an empty string for a non-finite input
 */
export function formatSastDayMonth(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return "";
  const d = new Date(timestamp + SAST_OFFSET_MS);
  return `${String(d.getUTCDate())} ${MONTHS[d.getUTCMonth()] ?? ""}`;
}

/**
 * Formats a timestamp as a short South African day with no time: `Tue 27 Oct`.
 *
 * @param timestamp - Milliseconds since the Unix epoch
 * @returns The formatted string, or an empty string for a non-finite input
 */
export function formatSastWeekday(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return "";
  const d = new Date(timestamp + SAST_OFFSET_MS);
  const weekday = WEEKDAYS[d.getUTCDay()] ?? "";
  const month = MONTHS[d.getUTCMonth()] ?? "";
  return `${weekday} ${String(d.getUTCDate())} ${month}`;
}

/**
 * Formats a timestamp as a short South African month and year: `Nov 2025`.
 *
 * @param timestamp - Milliseconds since the Unix epoch
 * @returns The formatted string, or an empty string for a non-finite input
 */
export function formatSastMonthYear(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return "";
  const d = new Date(timestamp + SAST_OFFSET_MS);
  const month = MONTHS[d.getUTCMonth()] ?? "";
  return `${month} ${String(d.getUTCFullYear())}`;
}

/**
 * Formats an instant for a datetime-local input whose label specifies SAST.
 * @param timestamp - Milliseconds since the Unix epoch.
 * @returns The South African wall time, or an empty string for an invalid date.
 */
export function formatSastInput(timestamp: number): string {
  const date = new Date(timestamp + SAST_OFFSET_MS);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 16) : "";
}

/**
 * Parses a SAST wall time from a datetime-local input.
 * @param value - The South African wall time.
 * @returns Milliseconds since the Unix epoch, or NaN for invalid input.
 */
export function parseSastInput(value: string): number {
  const timestamp = Date.parse(`${value}+02:00`);
  return formatSastInput(timestamp) === value ? timestamp : Number.NaN;
}
