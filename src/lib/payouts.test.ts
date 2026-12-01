import { describe, expect, it } from "vitest";

import {
  commissionLabel,
  dueState,
  dueStateLabel,
  formatBoundedCount,
  MAX_PAYOUT_REFERENCE_LENGTH,
  paidAtFromDateInput,
  parseFinanceTab,
  parsePayoutView,
  payoutAmountRows,
  sastDateInput,
  validateMarkPaid,
} from "./payouts";

/** Wed 2 Dec 2026, 10:00 SAST. */
const NOW = Date.parse("2026-12-02T10:00:00+02:00");
/** Tue 24 Nov 2026, 15:10 SAST. */
const CONFIRMED = Date.parse("2026-11-24T15:10:00+02:00");

describe("payout amount rows", () => {
  it("lists sale price, commission and VAT on commission as deductions", () => {
    expect(
      payoutAmountRows({
        salePrice: 52_000,
        commission: 4160,
        commissionRate: 0.08,
        vatRatePct: 15,
        vat: 624,
        payout: 47_216,
      })
    ).toEqual([
      { label: "Sale price", amount: 52_000 },
      { label: "Commission (8%)", amount: 4160, deduct: true },
      { label: "VAT on commission (15%)", amount: 624, deduct: true },
    ]);
  });

  it("names the rate only when there is one", () => {
    expect(commissionLabel(undefined)).toBe("Commission");
    expect(commissionLabel(0.075)).toBe("Commission (7.5%)");
  });
});

describe("due state", () => {
  it("is overdue from the day after the due date (SAST)", () => {
    const dueAt = Date.parse("2026-12-01T15:10:00+02:00");
    expect(dueState(dueAt, NOW)).toEqual({ kind: "overdue" });
    expect(dueStateLabel(dueState(dueAt, NOW))).toBe("Overdue");
  });

  it("is due today on the day, even after the hour has passed", () => {
    const dueAt = Date.parse("2026-12-02T08:00:00+02:00");
    expect(dueState(dueAt, NOW)).toEqual({ kind: "today" });
    expect(dueStateLabel({ kind: "today" })).toBe("Due today");
  });

  it("counts calendar days ahead, across the SAST midnight", () => {
    // 23:30 SAST on 2 Dec is still "today" though it is 21:30 UTC.
    expect(dueState(Date.parse("2026-12-02T23:30:00+02:00"), NOW)).toEqual({
      kind: "today",
    });
    expect(dueState(Date.parse("2026-12-03T00:30:00+02:00"), NOW)).toEqual({
      kind: "upcoming",
      days: 1,
    });
    expect(dueStateLabel({ kind: "upcoming", days: 1 })).toBe("Due tomorrow");
    expect(dueStateLabel({ kind: "upcoming", days: 5 })).toBe("Due in 5 days");
  });
});

describe("transfer date", () => {
  it("formats today in SAST", () => {
    // 23:30 UTC on 1 Dec is already 2 Dec in South Africa.
    expect(sastDateInput(Date.parse("2026-12-01T23:30:00Z"))).toBe(
      "2026-12-02"
    );
  });

  it("records midday SAST, kept between confirmation and now", () => {
    expect(paidAtFromDateInput("2026-11-30", CONFIRMED, NOW)).toBe(
      Date.parse("2026-11-30T12:00:00+02:00")
    );
    // Today, before midday: now.
    expect(paidAtFromDateInput("2026-12-02", CONFIRMED, NOW)).toBe(NOW);
    // The confirmation day, after midday: the confirmation.
    expect(paidAtFromDateInput("2026-11-24", CONFIRMED, NOW)).toBe(CONFIRMED);
  });

  it("rejects text that is not a real date", () => {
    expect(paidAtFromDateInput("", CONFIRMED, NOW)).toBeNull();
    expect(paidAtFromDateInput("2026-02-31", CONFIRMED, NOW)).toBeNull();
  });
});

describe("validateMarkPaid", () => {
  const form = {
    date: "2026-12-02",
    reference: "AB-P1140-0212",
    confirmedAt: CONFIRMED,
    now: NOW,
  };

  it("accepts today and a reference", () => {
    expect(validateMarkPaid(form)).toEqual({});
  });

  it("needs a date, not in the future and not before confirmation", () => {
    expect(validateMarkPaid({ ...form, date: "" }).date).toMatch(/Choose/);
    expect(validateMarkPaid({ ...form, date: "2026-12-03" }).date).toMatch(
      /future/
    );
    expect(validateMarkPaid({ ...form, date: "2026-11-23" }).date).toMatch(
      /before the buyer/
    );
  });

  it("needs a reference within the limit once trimmed", () => {
    expect(validateMarkPaid({ ...form, reference: "   " }).reference).toMatch(
      /Enter/
    );
    expect(
      validateMarkPaid({
        ...form,
        reference: "x".repeat(MAX_PAYOUT_REFERENCE_LENGTH + 1),
      }).reference
    ).toMatch(/at most 60/);
    expect(
      validateMarkPaid({
        ...form,
        reference: ` ${"x".repeat(MAX_PAYOUT_REFERENCE_LENGTH)} `,
      })
    ).toEqual({});
  });
});

describe("URL and count helpers", () => {
  it("reads the tab and view, defaulting to Overview and To pay", () => {
    expect(parseFinanceTab("payouts")).toBe("payouts");
    expect(parseFinanceTab(null)).toBe("overview");
    expect(parseFinanceTab("nope")).toBe("overview");
    expect(parsePayoutView("paid")).toBe("paid");
    expect(parsePayoutView(null)).toBe("pending");
  });

  it("shows a capped count with a plus", () => {
    expect(formatBoundedCount({ count: 2, capped: false })).toBe("2");
    expect(formatBoundedCount({ count: 100, capped: true })).toBe("100+");
  });
});
