import { describe, expect, it } from "vitest";

import {
  checkPaidOn,
  paidAtForDate,
  parseSastDateKey,
  sastDateKey,
  sastDayIndex,
} from "./sastDay";

const at = (iso: string) => Date.parse(iso);

describe("SAST days", () => {
  it("reads the SAST date, not the UTC one, either side of midnight", () => {
    // 23:30 SAST on 1 Dec is 21:30 UTC on 1 Dec; 00:05 SAST on 2 Dec is
    // 22:05 UTC on 1 Dec.
    expect(sastDateKey(at("2026-12-01T23:30:00+02:00"))).toBe("2026-12-01");
    expect(sastDateKey(at("2026-12-02T00:05:00+02:00"))).toBe("2026-12-02");
    expect(
      sastDayIndex(at("2026-12-02T00:05:00+02:00")) -
        sastDayIndex(at("2026-12-01T23:30:00+02:00"))
    ).toBe(1);
  });

  it("parses only real dates in YYYY-MM-DD form", () => {
    expect(parseSastDateKey("2026-12-01")).toBe(
      at("2026-12-01T00:00:00+02:00")
    );
    for (const bad of ["", "2026-02-31", "2026-13-01", "2026-12-1", "1 Dec"]) {
      expect(parseSastDateKey(bad)).toBeNull();
    }
  });

  it("checks a transfer date against the confirmation day and today", () => {
    const confirmedAt = at("2026-12-01T00:05:00+02:00");
    const now = at("2026-12-03T23:30:00+02:00");
    expect(checkPaidOn("nope", confirmedAt, now)).toBe("invalid");
    expect(checkPaidOn("2026-11-30", confirmedAt, now)).toBe("before");
    expect(checkPaidOn("2026-12-01", confirmedAt, now)).toBe("ok");
    expect(checkPaidOn("2026-12-03", confirmedAt, now)).toBe("ok");
    expect(checkPaidOn("2026-12-04", confirmedAt, now)).toBe("future");
  });

  it("stores midday SAST, kept between the confirmation and now", () => {
    const confirmedAt = at("2026-12-01T15:00:00+02:00");
    const now = at("2026-12-03T09:00:00+02:00");
    expect(paidAtForDate("2026-12-02", confirmedAt, now)).toBe(
      at("2026-12-02T12:00:00+02:00")
    );
    expect(paidAtForDate("2026-12-01", confirmedAt, now)).toBe(confirmedAt);
    expect(paidAtForDate("2026-12-03", confirmedAt, now)).toBe(now);
  });
});
