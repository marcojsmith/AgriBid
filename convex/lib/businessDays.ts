/** South Africa Standard Time is UTC+2 all year (no daylight saving). */
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

const FIXED_HOLIDAYS = [
  [0, 1],
  [2, 21],
  [3, 27],
  [4, 1],
  [5, 16],
  [7, 9],
  [8, 24],
  [11, 16],
  [11, 25],
  [11, 26],
] as const;

/**
 * Gregorian Easter Sunday using the Meeus/Jones/Butcher computus.
 * @param year - Calendar year.
 * @returns Easter Sunday in UTC calendar-date coordinates.
 */
function easterSunday(year: number): number {
  const goldenYear = year % 19;
  const century = Math.floor(year / 100);
  const yearOfCentury = year % 100;
  const solarCorrection = Math.floor(century / 4);
  const lunarCorrection = Math.floor(
    (century - Math.floor((century + 8) / 25) + 1) / 3
  );
  const epact =
    (19 * goldenYear + century - solarCorrection - lunarCorrection + 15) % 30;
  const weekdayOffset =
    (32 +
      2 * (century % 4) +
      2 * Math.floor(yearOfCentury / 4) -
      epact -
      (yearOfCentury % 4)) %
    7;
  const correction = Math.floor(
    (goldenYear + 11 * epact + 22 * weekdayOffset) / 451
  );
  const day = epact + weekdayOffset - 7 * correction + 114;
  return Date.UTC(year, Math.floor(day / 31) - 1, (day % 31) + 1);
}

/**
 * Recurring holidays from Schedule 1 and the section 2 Sunday observance.
 * @param year - Calendar year.
 * @returns Public holiday dates in UTC calendar-date coordinates.
 */
function holidays(year: number): Set<number> {
  const easter = easterSunday(year);
  const dates = [
    ...FIXED_HOLIDAYS.map(([month, day]) => Date.UTC(year, month, day)),
    easter - 2 * DAY_MS,
    easter + DAY_MS,
  ];
  const result = new Set(dates);
  for (const date of dates) {
    if (new Date(date).getUTCDay() === 0) result.add(date + DAY_MS);
  }
  return result;
}

function localDay(timestamp: number): number {
  return Math.floor((timestamp + SAST_OFFSET_MS) / DAY_MS) * DAY_MS;
}

function isWeekday(day: number): boolean {
  const weekday = new Date(day).getUTCDay();
  return weekday > 0 && weekday < 6;
}

/**
 * Whether a string is a real calendar date written `YYYY-MM-DD`, years 2000 to
 * 2099.
 * @param value - Candidate date.
 * @returns True for a valid date.
 */
export function isCalendarDate(value: string): boolean {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

/**
 * @param dates - `YYYY-MM-DD` SAST calendar dates.
 * @returns The same dates in UTC calendar-date coordinates.
 */
function proclaimedDays(dates: readonly string[]): Set<number> {
  return new Set(dates.map((date) => Date.parse(`${date}T00:00:00Z`)));
}

/**
 * The Nth South African business day after a date: weekends, the recurring
 * public holidays and the proclaimed dates do not count.
 *
 * @param start - Start date in UTC calendar-date coordinates, never counted.
 * @param days - Number of business days (whole number, 1 or more).
 * @param proclaimed - One-off public holidays as `YYYY-MM-DD` SAST dates.
 * @returns That date in UTC calendar-date coordinates.
 */
function nthBusinessDayAfter(
  start: number,
  days: number,
  proclaimed: readonly string[]
): number {
  const oneOff = proclaimedDays(proclaimed);
  let day = start;
  let year = new Date(day).getUTCFullYear();
  let publicHolidays = holidays(year);
  for (let remaining = days; remaining > 0;) {
    day += DAY_MS;
    const dayYear = new Date(day).getUTCFullYear();
    if (dayYear !== year) {
      year = dayYear;
      publicHolidays = holidays(year);
    }
    if (isWeekday(day) && !publicHolidays.has(day) && !oneOff.has(day)) {
      remaining--;
    }
  }
  return day;
}

/**
 * Adds business days to a timestamp, counting SAST (UTC+2, no DST) calendar
 * dates. Weekends, South African public holidays and proclaimed dates are
 * skipped and the time of day is kept, so Tue 11:00 plus 2 is Thu 11:00 and
 * Fri 11:00 plus 2 is Tue 11:00.
 *
 * The start date is never counted, so a start on a day off counts from the next
 * business day: Sat 11:00 plus 2 is Tue 11:00.
 *
 * @param fromMs - Start, epoch milliseconds
 * @param days - Business days to add (whole number, 0 or more)
 * @param proclaimed - One-off public holidays as `YYYY-MM-DD` SAST dates
 * @returns The deadline, epoch milliseconds
 */
export function addBusinessDays(
  fromMs: number,
  days: number,
  proclaimed: readonly string[] = []
): number {
  const start = localDay(fromMs);
  const due = nthBusinessDayAfter(
    start,
    Math.max(0, Math.floor(days)),
    proclaimed
  );
  return fromMs + (due - start);
}

/**
 * Closes the Nth South African business day after submission at 23:59:59.999 SAST.
 * @param fromMs - Submission instant.
 * @param days - Number of business days, beginning on the next business day.
 * @param proclaimed - One-off public holidays as `YYYY-MM-DD` SAST dates.
 * @returns The deadline in epoch milliseconds.
 */
export function closeOfBusinessDay(
  fromMs: number,
  days: number,
  proclaimed: readonly string[] = []
): number {
  const due = nthBusinessDayAfter(
    localDay(fromMs),
    Math.floor(days),
    proclaimed
  );
  return due + DAY_MS - SAST_OFFSET_MS - 1;
}

/**
 * Counts SA business dates after the start through the current SAST date.
 * @param fromMs - Submission instant, whose date is excluded.
 * @param throughMs - Instant whose date is included.
 * @param proclaimed - One-off public holidays as `YYYY-MM-DD` SAST dates.
 * @returns The business day number in the queue, or zero before day one.
 */
export function countSouthAfricanBusinessDays(
  fromMs: number,
  throughMs: number,
  proclaimed: readonly string[] = []
): number {
  const first = localDay(fromMs) + DAY_MS;
  const last = localDay(throughMs);
  if (first > last) return 0;
  const weeks = Math.floor(((last - first) / DAY_MS + 1) / 7);
  let count = weeks * 5;
  for (let day = first + weeks * 7 * DAY_MS; day <= last; day += DAY_MS) {
    if (isWeekday(day)) count++;
  }
  // One set, so a proclaimed date that is already a holiday counts once.
  const off = proclaimedDays(proclaimed);
  const lastYear = new Date(last).getUTCFullYear();
  for (let year = new Date(first).getUTCFullYear(); year <= lastYear; year++) {
    for (const day of holidays(year)) off.add(day);
  }
  for (const day of off) {
    if (day >= first && day <= last && isWeekday(day)) count--;
  }
  return count;
}
