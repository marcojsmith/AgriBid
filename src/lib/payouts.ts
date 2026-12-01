/**
 * Seller payout helpers shared by the seller's Sale details and the admin's
 * Finance → Payouts (ADR 0021): the amount rows, the due-date state and the
 * "Mark paid" form rules. Every amount comes from the payout snapshot; nothing
 * here recalculates it.
 */

import type { AmountRow } from "@/components/ds/AmountRows";

import { MAX_PAYOUT_REFERENCE_LENGTH } from "../../convex/constants";

export { MAX_PAYOUT_REFERENCE_LENGTH };

const DAY_MS = 24 * 60 * 60 * 1000;
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/** The snapshot amounts of one payout, in whole rand. */
export interface PayoutAmounts {
  salePrice: number;
  commission: number;
  /** The commission as a fraction (0.08), when it is a single percentage. */
  commissionRate?: number;
  /** VAT rate on the commission (15 = 15%). */
  vatRatePct: number;
  vat: number;
  payout: number;
}

/**
 * The commission label: "Commission (8%)", or "Commission" when the fees are
 * not a single percentage.
 *
 * @param rate - The commission as a fraction, if known
 * @returns The label
 */
export function commissionLabel(rate: number | undefined): string {
  return rate === undefined
    ? "Commission"
    : `Commission (${String(Math.round(rate * 1000) / 10)}%)`;
}

/**
 * The deduction rows of a payout: sale price, less the commission, less VAT
 * on the commission. There is no VAT line on the sale price (ADR 0017).
 *
 * @param payout - The payout snapshot
 * @returns The rows, for `AmountRows`
 */
export function payoutAmountRows(payout: PayoutAmounts): AmountRow[] {
  return [
    { label: "Sale price", amount: payout.salePrice },
    {
      label: commissionLabel(payout.commissionRate),
      amount: payout.commission,
      deduct: true,
    },
    {
      label: `VAT on commission (${String(payout.vatRatePct)}%)`,
      amount: payout.vat,
      deduct: true,
    },
  ];
}

/**
 * The South African calendar day of an instant, as a day number.
 *
 * @param ms - Epoch ms
 * @returns Whole days since the epoch in SAST
 */
function sastDay(ms: number): number {
  return Math.floor((ms + SAST_OFFSET_MS) / DAY_MS);
}

/** Where a pending payout stands against its due date. */
export type DueState =
  { kind: "overdue" } | { kind: "today" } | { kind: "upcoming"; days: number };

/**
 * Compares the due date with today by South African calendar day: overdue
 * from the day after it falls due, due today on the day, otherwise the number
 * of days to go.
 *
 * @param dueAt - When the payout is due (ms)
 * @param now - The clock (ms)
 * @returns The state
 */
export function dueState(dueAt: number, now: number): DueState {
  const days = sastDay(dueAt) - sastDay(now);
  if (days < 0) return { kind: "overdue" };
  if (days === 0) return { kind: "today" };
  return { kind: "upcoming", days };
}

/**
 * The label of a due state: "Overdue", "Due today", "Due in 3 days".
 *
 * @param state - The state
 * @returns The label
 */
export function dueStateLabel(state: DueState): string {
  switch (state.kind) {
    case "overdue":
      return "Overdue";
    case "today":
      return "Due today";
    case "upcoming":
      return state.days === 1
        ? "Due tomorrow"
        : `Due in ${String(state.days)} days`;
  }
}

/**
 * A South African calendar date for a date input: "2026-12-02".
 *
 * @param ms - Epoch ms
 * @returns "YYYY-MM-DD"
 */
export function sastDateInput(ms: number): string {
  return new Date(ms + SAST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * The instant recorded for a transfer made on a South African calendar day:
 * midday on that day, kept between the buyer's confirmation and now, so a
 * transfer on the day of confirmation or today is always accepted.
 *
 * @param value - "YYYY-MM-DD" from the date input
 * @param confirmedAt - When the buyer's payment was confirmed (ms)
 * @param now - The clock (ms)
 * @returns Epoch ms, or null when the value is not a real date
 */
export function paidAtFromDateInput(
  value: string,
  confirmedAt: number,
  now: number
): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number) as [number, number, number];
  const utc = Date.UTC(y, mo - 1, d, 12);
  const back = new Date(utc);
  if (back.getUTCDate() !== d || back.getUTCMonth() !== mo - 1) return null;
  const midday = utc - SAST_OFFSET_MS;
  return Math.min(Math.max(midday, confirmedAt), now);
}

/** Field errors of the Mark paid form. */
export interface MarkPaidErrors {
  date?: string;
  reference?: string;
}

/**
 * Checks the Mark paid form: a real date from the day the buyer's payment was
 * confirmed up to today (SAST), and a reference of 1 to
 * {@link MAX_PAYOUT_REFERENCE_LENGTH} characters once trimmed.
 *
 * @param form - The form
 * @param form.date - "YYYY-MM-DD"
 * @param form.reference - The transfer reference
 * @param form.confirmedAt - When the buyer's payment was confirmed (ms)
 * @param form.now - The clock (ms)
 * @returns The errors; empty when the form is valid
 */
export function validateMarkPaid(form: {
  date: string;
  reference: string;
  confirmedAt: number;
  now: number;
}): MarkPaidErrors {
  const errors: MarkPaidErrors = {};
  if (paidAtFromDateInput(form.date, form.confirmedAt, form.now) === null) {
    errors.date = "Choose the date of the transfer.";
  } else if (form.date > sastDateInput(form.now)) {
    errors.date = "The date can't be in the future.";
  } else if (form.date < sastDateInput(form.confirmedAt)) {
    errors.date = "The date can't be before the buyer's payment.";
  }
  const reference = form.reference.trim();
  if (reference === "") {
    errors.reference = "Enter the transfer reference.";
  } else if (reference.length > MAX_PAYOUT_REFERENCE_LENGTH) {
    errors.reference = `Use at most ${String(MAX_PAYOUT_REFERENCE_LENGTH)} characters.`;
  }
  return errors;
}

/** The Finance page tabs (`?tab=`). */
export type FinanceTabValue = "overview" | "payouts";

/**
 * Reads the Finance tab from the URL; anything unknown is Overview.
 *
 * @param raw - The `tab` search parameter
 * @returns The tab
 */
export function parseFinanceTab(raw: string | null): FinanceTabValue {
  return raw === "payouts" ? "payouts" : "overview";
}

/** The Payouts views (`?view=`): still to pay, or paid. */
export type PayoutView = "pending" | "paid";

/**
 * Reads the Payouts view from the URL; anything unknown is To pay.
 *
 * @param raw - The `view` search parameter
 * @returns The view
 */
export function parsePayoutView(raw: string | null): PayoutView {
  return raw === "paid" ? "paid" : "pending";
}

/** The admin menu link straight to the Payouts tab. */
export const PAYOUTS_PATH = "/admin/finance?tab=payouts";

/**
 * A bounded count for a tab: "100+" when capped.
 *
 * @param bounded - The count and whether it stopped at the limit
 * @param bounded.count - The count
 * @param bounded.capped - True when more exist
 * @returns The text
 */
export function formatBoundedCount(bounded: {
  count: number;
  capped: boolean;
}): string {
  return bounded.capped ? `${String(bounded.count)}+` : String(bounded.count);
}
