import { describe, it, expect } from "vitest";

import {
  countdownTone,
  formatClosesIn,
  formatRemaining,
  formatClosing,
} from "./countdown";

describe("countdownTone", () => {
  it("is neutral at or above one hour, amber below, red below ten minutes", () => {
    expect(countdownTone(3_600_000)).toBe("neutral");
    expect(countdownTone(3_599_999)).toBe("warn");
    expect(countdownTone(600_000)).toBe("warn");
    expect(countdownTone(599_999)).toBe("urgent");
    expect(countdownTone(0)).toBe("neutral");
  });
});

describe("formatRemaining", () => {
  it("shows minutes and seconds only in the final 10 minutes", () => {
    expect(formatRemaining(5_000)).toBe("0m 5s");
    expect(formatRemaining(112_000)).toBe("1m 52s");
    expect(formatRemaining(599_000)).toBe("9m 59s");
  });

  it("shows minutes only from 10 minutes to one hour", () => {
    expect(formatRemaining(600_000)).toBe("10m");
    expect(formatRemaining(2_530_000)).toBe("42m");
    expect(formatRemaining(3_599_000)).toBe("59m");
  });

  it("shows hours and minutes from one hour, with no seconds", () => {
    expect(formatRemaining(3_600_000)).toBe("1h 0m");
    expect(formatRemaining(3_661_000)).toBe("1h 1m");
    expect(formatRemaining(85_080_000)).toBe("23h 38m");
  });

  it("shows days and hours from one day, with no minutes", () => {
    expect(formatRemaining(86_400_000)).toBe("1d 0h");
    expect(formatRemaining(90_061_000)).toBe("1d 1h");
    expect(formatRemaining(518_400_000 - 1000)).toBe("5d 23h");
  });
});

describe("formatClosesIn", () => {
  it("prefixes the relative time", () => {
    expect(formatClosesIn(2 * 86_400_000 + 3 * 3_600_000)).toBe(
      "Closes in 2d 3h"
    );
    expect(formatClosesIn(112_000)).toBe("Closes in 1m 52s");
  });

  it("says Closed once the time has passed or is invalid", () => {
    expect(formatClosesIn(0)).toBe("Closed");
    expect(formatClosesIn(-5)).toBe("Closed");
    expect(formatClosesIn(Number.NaN)).toBe("Closed");
  });
});

describe("formatClosing", () => {
  const DAY = 24 * 60 * 60 * 1000;
  // 23 Dec 2026, 12:00 SAST.
  const now = Date.UTC(2026, 11, 23, 10, 0);

  it("counts down up to and including 7 days away", () => {
    expect(formatClosing(now + 7 * DAY, now)).toBe("Closes in 7d 0h");
    expect(formatClosing(now + 2 * DAY, now)).toBe("Closes in 2d 0h");
  });

  it("shows the date beyond 7 days, with the year when it is not this one", () => {
    const later = Date.UTC(2026, 2, 1, 10, 0);
    expect(formatClosing(Date.UTC(2026, 2, 28, 10, 0), later)).toBe(
      "Closes 28 Mar"
    );
    expect(formatClosing(now + 7 * DAY + 1, now)).toBe("Closes 30 Dec");
    expect(formatClosing(Date.UTC(2027, 2, 28, 10, 0), now)).toBe(
      "Closes 28 Mar 2027"
    );
  });

  it("uses the South African day around midnight", () => {
    // 22:30 UTC on 9 Jan is 00:30 on 10 Jan in South Africa.
    expect(formatClosing(Date.UTC(2027, 0, 9, 22, 30), now)).toBe(
      "Closes 10 Jan 2027"
    );
    expect(formatClosing(Date.UTC(2027, 0, 9, 21, 30), now)).toBe(
      "Closes 9 Jan 2027"
    );
  });

  it("uses the South African year around New Year", () => {
    // Already 2027 in South Africa, so a 2027 date needs no year.
    const newYear = Date.UTC(2026, 11, 31, 22, 30);
    expect(formatClosing(Date.UTC(2027, 0, 20, 10, 0), newYear)).toBe(
      "Closes 20 Jan"
    );
    // Still 2026 in South Africa an hour earlier.
    expect(
      formatClosing(Date.UTC(2027, 0, 20, 10, 0), newYear - 3_600_000)
    ).toBe("Closes 20 Jan 2027");
  });

  it("says Closed once the time has passed", () => {
    expect(formatClosing(now, now)).toBe("Closed");
  });
});
