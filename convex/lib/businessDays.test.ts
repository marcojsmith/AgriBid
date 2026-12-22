import { describe, expect, it } from "vitest";

import {
  addBusinessDays,
  isCalendarDate,
  closeOfBusinessDay,
  countSouthAfricanBusinessDays,
} from "./businessDays";

/**
 * SAST (UTC+2) wall-clock time as epoch ms.
 *
 * @param y - Year
 * @param m - Month (1-12)
 * @param d - Day of month
 * @param h - Hour in SAST
 * @param min - Minute
 * @returns Epoch milliseconds
 */
const sast = (y: number, m: number, d: number, h = 11, min = 0): number =>
  Date.UTC(y, m - 1, d, h - 2, min);

describe("addBusinessDays", () => {
  it("Tue 24 Nov 2026 11:00 + 2 = Thu 26 Nov 11:00", () => {
    expect(addBusinessDays(sast(2026, 11, 24), 2)).toBe(sast(2026, 11, 26));
  });

  it("Wed + 2 = Fri", () => {
    expect(addBusinessDays(sast(2026, 11, 25), 2)).toBe(sast(2026, 11, 27));
  });

  it("Thu + 2 = Mon", () => {
    expect(addBusinessDays(sast(2026, 11, 26), 2)).toBe(sast(2026, 11, 30));
  });

  it("Fri 11:00 + 2 = Tue 11:00", () => {
    expect(addBusinessDays(sast(2026, 11, 27), 2)).toBe(sast(2026, 12, 1));
  });

  it("Sat + 2 = Tue, same time of day", () => {
    expect(addBusinessDays(sast(2026, 11, 28, 15, 30), 2)).toBe(
      sast(2026, 12, 1, 15, 30)
    );
  });

  it("Sun + 2 = Tue", () => {
    expect(addBusinessDays(sast(2026, 11, 29), 2)).toBe(sast(2026, 12, 1));
  });

  it("counts in SAST: Fri 23:30 UTC is already Saturday 01:30 in SAST", () => {
    // Fri 27 Nov 23:30 UTC = Sat 28 Nov 01:30 SAST -> + 2 = Tue 1 Dec 01:30 SAST
    // = Mon 30 Nov 23:30 UTC.
    expect(addBusinessDays(Date.UTC(2026, 10, 27, 23, 30), 2)).toBe(
      Date.UTC(2026, 10, 30, 23, 30)
    );
  });

  it("zero days returns the same instant", () => {
    const t = sast(2026, 11, 28);
    expect(addBusinessDays(t, 0)).toBe(t);
  });

  it("negative or fractional days are clamped to whole non-negative days", () => {
    const t = sast(2026, 11, 24);
    expect(addBusinessDays(t, -3)).toBe(t);
    expect(addBusinessDays(t, 2.9)).toBe(sast(2026, 11, 26));
  });

  it("five business days is one calendar week", () => {
    expect(addBusinessDays(sast(2026, 11, 24), 5)).toBe(sast(2026, 12, 1));
  });
});

describe("addBusinessDays public holidays", () => {
  it.each([
    ["Easter", sast(2026, 4, 2), sast(2026, 4, 8)],
    ["24 to 28 December 2026", sast(2026, 12, 24), sast(2026, 12, 29)],
    [
      "a Sunday Boxing Day observed on Monday",
      sast(2027, 12, 24),
      sast(2027, 12, 29),
    ],
    [
      "a Sunday holiday observed on Monday",
      sast(2026, 8, 7),
      sast(2026, 8, 12),
    ],
    ["the year boundary", sast(2026, 12, 30), sast(2027, 1, 4)],
    [
      "a sale on a holiday",
      sast(2026, 12, 25, 15, 30),
      sast(2026, 12, 29, 15, 30),
    ],
  ])("skips %s and keeps the time of day", (_name, from, due) => {
    expect(addBusinessDays(from, 2)).toBe(due);
    expect(addBusinessDays(from, 2, [])).toBe(due);
  });

  it("uses the SAST date when the UTC date is still the day before", () => {
    // Thu 31 Dec 22:30 UTC is Fri 1 Jan 00:30 SAST.
    expect(addBusinessDays(Date.UTC(2026, 11, 31, 22, 30), 2)).toBe(
      sast(2027, 1, 5, 0, 30)
    );
    // 3 Nov 23:30 SAST and 4 Nov 00:30 SAST, around a proclaimed 4 Nov.
    const proclaimed = ["2026-11-04"];
    expect(addBusinessDays(sast(2026, 11, 3, 23, 30), 1, proclaimed)).toBe(
      sast(2026, 11, 5, 23, 30)
    );
    expect(addBusinessDays(sast(2026, 11, 4, 0, 30), 1, proclaimed)).toBe(
      sast(2026, 11, 5, 0, 30)
    );
  });

  it("skips proclaimed dates, without moving a Sunday one to Monday", () => {
    expect(addBusinessDays(sast(2026, 11, 3), 2, ["2026-11-04"])).toBe(
      sast(2026, 11, 6)
    );
    expect(addBusinessDays(sast(2026, 11, 6), 1, ["2026-11-08"])).toBe(
      sast(2026, 11, 9)
    );
  });
});

describe("South African review calendar", () => {
  it("skips Good Friday and Family Day, with the deadline at SAST midnight minus one millisecond", () => {
    expect(closeOfBusinessDay(sast(2026, 4, 2), 2)).toBe(
      sast(2026, 4, 9, 0) - 1
    );
  });

  it("observes a Sunday holiday on Monday and starts counting the next business day", () => {
    expect(closeOfBusinessDay(sast(2026, 8, 9), 1)).toBe(
      sast(2026, 8, 12, 0) - 1
    );
    expect(
      countSouthAfricanBusinessDays(sast(2026, 8, 7), sast(2026, 8, 11))
    ).toBe(1);
  });

  it("does not substitute Saturday holidays or move a Sunday observance beyond Monday", () => {
    expect(closeOfBusinessDay(sast(2026, 3, 20), 1)).toBe(
      sast(2026, 3, 24, 0) - 1
    );
    expect(closeOfBusinessDay(sast(2033, 12, 23), 1)).toBe(
      sast(2033, 12, 28, 0) - 1
    );
  });

  it("counts the local calendar date at midnight and excludes submission day", () => {
    expect(
      countSouthAfricanBusinessDays(
        sast(2026, 11, 30),
        sast(2026, 12, 1, 0) - 1
      )
    ).toBe(0);
    expect(
      countSouthAfricanBusinessDays(sast(2026, 11, 30), sast(2026, 12, 1, 0))
    ).toBe(1);
    expect(
      countSouthAfricanBusinessDays(sast(2026, 12, 1), sast(2026, 11, 30))
    ).toBe(0);
  });

  it("crosses years and skips New Year's Day", () => {
    expect(closeOfBusinessDay(sast(2026, 12, 31), 1)).toBe(
      sast(2027, 1, 5, 0) - 1
    );
    expect(
      countSouthAfricanBusinessDays(sast(2026, 12, 24), sast(2027, 1, 4))
    ).toBe(5);
  });
});

describe("proclaimed one-off holidays", () => {
  // Wed 4 Nov 2026 is an ordinary weekday (used here as a proclaimed date).
  const PROCLAIMED = ["2026-11-04"];

  it("skips a proclaimed weekday in the review deadline", () => {
    expect(closeOfBusinessDay(sast(2026, 11, 3), 1)).toBe(
      sast(2026, 11, 5, 0) - 1
    );
    expect(closeOfBusinessDay(sast(2026, 11, 3), 1, PROCLAIMED)).toBe(
      sast(2026, 11, 6, 0) - 1
    );
  });

  it("uses the SAST date at midnight boundaries", () => {
    // 3 Nov 23:59 SAST: the 4th is skipped.
    expect(closeOfBusinessDay(sast(2026, 11, 3, 23, 59), 1, PROCLAIMED)).toBe(
      sast(2026, 11, 6, 0) - 1
    );
    // 4 Nov 00:00 SAST (3 Nov 22:00 UTC): counting starts on the 5th.
    expect(closeOfBusinessDay(sast(2026, 11, 4, 0), 1, PROCLAIMED)).toBe(
      sast(2026, 11, 6, 0) - 1
    );
    expect(
      countSouthAfricanBusinessDays(
        sast(2026, 11, 3),
        sast(2026, 11, 5, 0) - 1,
        PROCLAIMED
      )
    ).toBe(0);
    expect(
      countSouthAfricanBusinessDays(
        sast(2026, 11, 3),
        sast(2026, 11, 5, 0),
        PROCLAIMED
      )
    ).toBe(1);
  });

  it("does not skip or count twice a date that is a weekend or already a holiday", () => {
    // Sat 7 Nov and Heritage Day (Thu 24 Sep).
    const overlapping = ["2026-11-07", "2026-09-24", "2026-09-24"];
    expect(closeOfBusinessDay(sast(2026, 11, 6), 1, overlapping)).toBe(
      sast(2026, 11, 10, 0) - 1
    );
    expect(closeOfBusinessDay(sast(2026, 9, 23), 1, overlapping)).toBe(
      sast(2026, 9, 26, 0) - 1
    );
    expect(
      countSouthAfricanBusinessDays(
        sast(2026, 9, 23),
        sast(2026, 9, 25),
        overlapping
      )
    ).toBe(1);
    expect(
      countSouthAfricanBusinessDays(
        sast(2026, 11, 6),
        sast(2026, 11, 9),
        overlapping
      )
    ).toBe(1);
  });

  it("does not move a proclaimed Sunday to Monday", () => {
    expect(closeOfBusinessDay(sast(2026, 11, 6), 1, ["2026-11-08"])).toBe(
      sast(2026, 11, 10, 0) - 1
    );
  });
});

describe("isCalendarDate", () => {
  it.each(["2026-11-04", "2028-02-29"])("accepts %s", (date) => {
    expect(isCalendarDate(date)).toBe(true);
  });

  it.each([
    "",
    "2026-2-3",
    "2026-02-29",
    "2026-13-01",
    "2026-00-10",
    "2026-11-31",
    "04-11-2026",
    "2026-11-04 ",
    "2026-11-04T00:00",
    "1999-12-31",
    "2100-01-01",
  ])("rejects %j", (date) => {
    expect(isCalendarDate(date)).toBe(false);
  });
});
