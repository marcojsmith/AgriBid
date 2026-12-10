import { describe, expect, it } from "vitest";

import {
  comparisonPeriods,
  sastDayEnd,
  sastDayStart,
  sastMonthStart,
} from "./dashboardPeriods";

// Epoch ms of a SAST wall-clock time (SAST is UTC+2 all year).
const sast = (
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): number => Date.UTC(year, month - 1, day, hour - 2, minute, second, ms);

describe("sastDayStart / sastDayEnd", () => {
  it("starts the day at 00:00 SAST, which is 22:00 UTC the day before", () => {
    expect(sastDayStart(sast(2026, 12, 10, 15, 30))).toBe(sast(2026, 12, 10));
    expect(new Date(sastDayStart(sast(2026, 12, 10, 15))).toISOString()).toBe(
      "2026-12-09T22:00:00.000Z"
    );
  });

  it("treats 23:59:59.999 SAST as still today and 00:00 as the next day", () => {
    const lastMs = sast(2026, 12, 10, 23, 59, 59, 999);
    expect(sastDayStart(lastMs)).toBe(sast(2026, 12, 10));
    expect(sastDayEnd(lastMs)).toBe(lastMs);
    expect(sastDayStart(lastMs + 1)).toBe(sast(2026, 12, 11));
  });
});

describe("sastMonthStart", () => {
  it("is the first instant of the SAST month", () => {
    expect(sastMonthStart(sast(2026, 12, 10, 12))).toBe(sast(2026, 12, 1));
  });

  it("uses the SAST month, not the UTC month, around midnight", () => {
    // 00:30 SAST on 1 Dec is still 30 Nov in UTC.
    const early = sast(2026, 12, 1, 0, 30);
    expect(new Date(early).getUTCMonth()).toBe(10);
    expect(sastMonthStart(early)).toBe(sast(2026, 12, 1));
    // 23:59:59.999 SAST on 30 Nov belongs to November.
    expect(sastMonthStart(sast(2026, 11, 30, 23, 59, 59, 999))).toBe(
      sast(2026, 11, 1)
    );
  });
});

describe("comparisonPeriods", () => {
  it("compares month to date with the same elapsed time last month", () => {
    const now = sast(2026, 12, 2, 12);
    const { current, previous } = comparisonPeriods(now);
    expect(current).toEqual({ from: sast(2026, 12, 1), to: now });
    expect(previous).toEqual({
      from: sast(2026, 11, 1),
      to: sast(2026, 11, 2, 12),
    });
  });

  it("covers just the first instant on the first of the month", () => {
    const now = sast(2026, 12, 1);
    const { current, previous } = comparisonPeriods(now);
    expect(current).toEqual({ from: now, to: now });
    expect(previous).toEqual({
      from: sast(2026, 11, 1),
      to: sast(2026, 11, 1),
    });
  });

  it("clamps to the end of a shorter previous month", () => {
    // 31 Mar has no counterpart in February: stop at the end of February.
    const now = sast(2026, 3, 31, 12);
    const { previous } = comparisonPeriods(now);
    expect(previous.from).toBe(sast(2026, 2, 1));
    expect(previous.to).toBe(sast(2026, 2, 28, 23, 59, 59, 999));
  });

  it("rolls back across a year boundary", () => {
    const { previous } = comparisonPeriods(sast(2027, 1, 15, 8));
    expect(previous.from).toBe(sast(2026, 12, 1));
    expect(previous.to).toBe(sast(2026, 12, 15, 8));
  });
});
