/**
 * The Finance → Accounting screen's pure rules: the date range, file names and
 * how a reconciliation problem is worded (ADR 0046).
 */

import type { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

import { parseSastDateKey, sastDateKey } from "../../convex/lib/sastDay";

/** One problem the reconciliation check reports. */
export type ReconciliationIssue = FunctionReturnType<
  typeof api.admin.reconciliation.checkReconciliation
>["issues"][number];

/** How the range was chosen. */
export type PeriodPreset = "last-month" | "this-month" | "custom";

/** Two South African calendar days ("YYYY-MM-DD"), both included. */
export interface DayRange {
  from: string;
  to: string;
}

/**
 * The range of a preset, by the South African calendar.
 *
 * @param preset - Last month (whole) or this month (up to today)
 * @param now - The clock (ms)
 * @returns The two days
 */
export function presetRange(
  preset: Exclude<PeriodPreset, "custom">,
  now: number
): DayRange {
  const today = sastDateKey(now);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  if (preset === "this-month") {
    return { from: `${today.slice(0, 7)}-01`, to: today };
  }
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return {
    from: day(Date.UTC(year, month - 1, 1)),
    to: day(Date.UTC(year, month, 0)),
  };
}

/**
 * Why a range can't be used, by field. The backend refuses the same ranges.
 *
 * @param from - First day
 * @param to - Last day
 * @returns Nothing when the range is usable
 */
export function rangeErrors(
  from: string,
  to: string
): { from?: string; to?: string } {
  const start = parseSastDateKey(from);
  const end = parseSastDateKey(to);
  if (start === null) return { from: "Choose a date." };
  if (end === null) return { to: "Choose a date." };
  if (end < start) return { to: "The last date can’t be before the first." };
  return {};
}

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
 * A valid range as text: "1–30 Nov 2026".
 *
 * @param from - First day
 * @param to - Last day
 * @returns The text
 */
export function formatDayRange(from: string, to: string): string {
  const parts = (key: string) => {
    const [year, month, day] = key.split("-").map(Number) as [
      number,
      number,
      number,
    ];
    return { year, month: MONTHS.at(month - 1) ?? "", day };
  };
  const a = parts(from);
  const b = parts(to);
  const end = `${String(b.day)} ${b.month} ${String(b.year)}`;
  if (from === to) return end;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${String(a.day)}–${end}`;
  const startYear = a.year === b.year ? "" : ` ${String(a.year)}`;
  return `${String(a.day)} ${a.month}${startYear} – ${end}`;
}

/**
 * The name a downloaded export is saved under.
 *
 * @param kind - The export, for example "lot-payments"
 * @param from - First day
 * @param to - Last day
 * @returns The file name
 */
export function exportFileName(kind: string, from: string, to: string): string {
  return `agribid-${kind}-${from}-to-${to}.csv`;
}

/** What the admin reads for each problem the check can report. */
export const ISSUE_LABELS: Record<ReconciliationIssue["type"], string> = {
  no_payment: "No payment record",
  no_ledger_rows: "No fees recorded",
  ledger_too_large: "Too many fee rows to check (over 50)",
  ledger_price_differs: "Fees were charged on a different price",
  premium_differs: "Buyer fees don’t match the fee ledger",
  commission_differs: "Commission doesn’t match the fee ledger",
  payment_total_differs: "Payment total doesn’t add up",
  payment_due_differs: "Amount due doesn’t add up",
  payment_seller_differs: "Payment names a different seller",
  payment_buyer_differs: "Payment names someone other than the winner",
  deposit_credit_differs: "Deposit credit doesn’t match the buyer’s deposit",
  no_payout: "Buyer paid, but there is no seller payout",
  payout_without_confirmed_payment: "Seller payout without a confirmed payment",
  payout_link_differs: "Payout is linked to a different payment",
  payout_seller_differs: "Payout names a different seller",
  payout_vat_differs: "Payout VAT is wrong for its commission",
  payout_price_differs: "Payout uses a different sale price",
  payout_total_differs: "Payout amount doesn’t add up",
};

/**
 * The figures that disagree, labelled by where each came from.
 *
 * @param issue - The problem
 * @returns Label and rand pairs, in the order shown
 */
export function issueAmounts(issue: ReconciliationIssue): [string, number][] {
  const figures: [string, number | undefined][] = [
    ["Fee ledger", issue.ledger],
    ["Payment", issue.payment],
    ["Payout", issue.payout],
    ["Lot", issue.lot],
    ["Deposit", issue.deposit],
    ["Should be", issue.sum],
  ];
  return figures.flatMap(([label, amount]): [string, number][] =>
    amount === undefined ? [] : [[label, amount]]
  );
}

/** One lot and everything wrong with it. */
export interface ProblemLot {
  lotId: ReconciliationIssue["lotId"];
  lotTitle: string;
  lotNumber?: number;
  paymentReference?: string;
  issues: ReconciliationIssue[];
}

/**
 * Groups problems by lot, keeping the order they were reported in.
 *
 * @param issues - The problems
 * @returns One entry per lot
 */
export function groupByLot(
  issues: readonly ReconciliationIssue[]
): ProblemLot[] {
  const lots = new Map<ReconciliationIssue["lotId"], ProblemLot>();
  for (const issue of issues) {
    const lot = lots.get(issue.lotId);
    if (lot) {
      lot.issues.push(issue);
    } else {
      const { lotId, lotTitle, lotNumber, paymentReference } = issue;
      lots.set(lotId, {
        lotId,
        lotTitle,
        lotNumber,
        paymentReference,
        issues: [issue],
      });
    }
  }
  return [...lots.values()];
}

/**
 * The headline of a check that found something.
 *
 * @param problems - Number of problems
 * @param lots - Number of lots with any
 * @returns "4 problems in 3 lots"
 */
export function countProblemLots(problems: number, lots: number): string {
  const plural = (n: number, word: string) =>
    `${String(n)} ${word}${n === 1 ? "" : "s"}`;
  return `${plural(problems, "problem")} in ${plural(lots, "lot")}`;
}
