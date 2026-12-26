import { describe, expect, it } from "vitest";

import {
  countProblemLots,
  exportFileName,
  formatDayRange,
  groupByLot,
  ISSUE_LABELS,
  issueAmounts,
  presetRange,
  rangeErrors,
  type ReconciliationIssue,
} from "./accounting";

/** 25 December 2026, 10:00 SAST. */
const NOW = Date.UTC(2026, 11, 25, 8);

const issue = (
  lotId: string,
  type: ReconciliationIssue["type"],
  extra: Partial<ReconciliationIssue> = {}
): ReconciliationIssue => ({
  type,
  lotId: lotId as ReconciliationIssue["lotId"],
  lotTitle: `Lot ${lotId}`,
  ...extra,
});

describe("presetRange", () => {
  it("is the whole previous month", () => {
    expect(presetRange("last-month", NOW)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
  });

  it("crosses the year in January", () => {
    expect(presetRange("last-month", Date.UTC(2027, 0, 5))).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
  });

  it("uses the South African day, not the UTC one", () => {
    // 31 Dec 23:00 UTC is already 1 January in South Africa.
    const now = Date.UTC(2026, 11, 31, 23);
    expect(presetRange("last-month", now)).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(presetRange("this-month", now)).toEqual({
      from: "2027-01-01",
      to: "2027-01-01",
    });
  });

  it("runs this month up to today", () => {
    expect(presetRange("this-month", NOW)).toEqual({
      from: "2026-12-01",
      to: "2026-12-25",
    });
  });
});

describe("rangeErrors", () => {
  it("accepts a valid range, including a single day", () => {
    expect(rangeErrors("2026-11-01", "2026-11-30")).toEqual({});
    expect(rangeErrors("2026-11-01", "2026-11-01")).toEqual({});
  });

  it("refuses a last date before the first", () => {
    expect(rangeErrors("2026-11-30", "2026-11-01")).toEqual({
      to: "The last date can’t be before the first.",
    });
  });

  it("names the field that has no real date", () => {
    expect(rangeErrors("", "2026-11-01")).toEqual({ from: "Choose a date." });
    expect(rangeErrors("2026-11-01", "2026-02-30")).toEqual({
      to: "Choose a date.",
    });
  });
});

describe("formatDayRange", () => {
  it.each([
    ["2026-11-01", "2026-11-30", "1–30 Nov 2026"],
    ["2026-11-05", "2026-11-05", "5 Nov 2026"],
    ["2026-11-28", "2026-12-03", "28 Nov – 3 Dec 2026"],
    ["2025-12-30", "2026-01-03", "30 Dec 2025 – 3 Jan 2026"],
  ])("formats %s to %s", (from, to, text) => {
    expect(formatDayRange(from, to)).toBe(text);
  });
});

describe("exportFileName", () => {
  it("names the export and its range", () => {
    expect(exportFileName("lot-payments", "2026-11-01", "2026-11-30")).toBe(
      "agribid-lot-payments-2026-11-01-to-2026-11-30.csv"
    );
  });
});

describe("problem wording", () => {
  it("has the approved wording for all 18 types", () => {
    expect(Object.keys(ISSUE_LABELS)).toHaveLength(18);
    expect(ISSUE_LABELS.no_payout).toBe(
      "Buyer paid, but there is no seller payout"
    );
    expect(ISSUE_LABELS.payment_buyer_differs).toBe(
      "Payment names someone other than the winner"
    );
  });

  it("labels each figure by where it came from, zero included", () => {
    expect(
      issueAmounts(
        issue("a", "deposit_credit_differs", { payment: 5000, deposit: 0 })
      )
    ).toEqual([
      ["Payment", 5000],
      ["Deposit", 0],
    ]);
    expect(
      issueAmounts(
        issue("a", "ledger_price_differs", { ledger: 401, lot: 400 })
      )
    ).toEqual([
      ["Fee ledger", 401],
      ["Lot", 400],
    ]);
    expect(
      issueAmounts(
        issue("a", "payout_total_differs", { payout: 10, sum: 11.5 })
      )
    ).toEqual([
      ["Payout", 10],
      ["Should be", 11.5],
    ]);
    expect(issueAmounts(issue("a", "no_payout"))).toEqual([]);
  });
});

describe("groupByLot", () => {
  it("puts each lot's problems together in the order received", () => {
    const issues = [
      issue("a", "no_payout"),
      issue("b", "no_payment"),
      issue("a", "premium_differs"),
    ];
    const lots = groupByLot(issues);
    expect(lots.map((lot) => lot.lotId)).toEqual(["a", "b"]);
    expect(lots.flatMap((lot) => lot.issues.map((i) => i.type))).toEqual([
      "no_payout",
      "premium_differs",
      "no_payment",
    ]);
  });

  it("words the total", () => {
    expect(countProblemLots(1, 1)).toBe("1 problem in 1 lot");
    expect(countProblemLots(4, 3)).toBe("4 problems in 3 lots");
  });
});
