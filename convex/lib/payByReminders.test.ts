import { describe, it, expect } from "vitest";

import { dueLabelFor } from "./payByReminders";

/** Thu 26 Nov 2026, 10:00 SAST: the moment the reminders are judged at. */
const THU_10AM = Date.UTC(2026, 10, 26, 8, 0);

describe("dueLabelFor", () => {
  it("says today when the deadline falls on the same SAST day", () => {
    // Thu 26 Nov, 17:00 SAST.
    expect(dueLabelFor(Date.UTC(2026, 10, 26, 15, 0), THU_10AM)).toBe("today");
  });

  it("says tomorrow for the next SAST day", () => {
    // Fri 27 Nov, 09:00 SAST.
    expect(dueLabelFor(Date.UTC(2026, 10, 27, 7, 0), THU_10AM)).toBe(
      "tomorrow"
    );
  });

  it("names the weekday for any later day", () => {
    // Mon 30 Nov, 17:00 SAST.
    expect(dueLabelFor(Date.UTC(2026, 10, 30, 15, 0), THU_10AM)).toBe("Monday");
  });

  it("judges the SAST day, not the UTC day, at midnight", () => {
    // 00:30 SAST on Fri 27 Nov is still Thu 26 Nov in UTC.
    expect(
      dueLabelFor(Date.UTC(2026, 10, 26, 22, 30), Date.UTC(2026, 10, 26, 20, 0))
    ).toBe("tomorrow");
  });
});
