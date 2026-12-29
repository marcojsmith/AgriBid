/**
 * Seller payout helpers shared by the seller's Sale details and the admin's
 * Finance → Payouts (ADR 0021): the amount rows, the due-date state and the
 * "Mark paid" form rules. Every amount comes from the payout snapshot; nothing
 * here recalculates it.
 */

import type { AmountRow } from "@/components/ds/AmountRows";

import { MAX_PAYOUT_REFERENCE_LENGTH } from "../../convex/constants";
import {
  checkPaidOn,
  sastDateKey,
  sastDayIndex,
} from "../../convex/lib/sastDay";

export { MAX_PAYOUT_REFERENCE_LENGTH, sastDateKey };

/** The snapshot amounts of one payout, in rand to the cent. */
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
 * A fraction as a percentage, to two decimals at most: 0.075 is "7.5%".
 *
 * @param rate - The fraction
 * @returns The text
 */
export function percentText(rate: number): string {
  return `${String(Math.round(rate * 10_000) / 100)}%`;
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
    : `Commission (${percentText(rate)})`;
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

/** Where a pending payout stands against its due date. */
export type DueState =
  { kind: "overdue" } | { kind: "today" } | { kind: "upcoming"; days: number };

/**
 * Compares the due date with today by South African calendar day: overdue
 * from the day after it falls due, due today on the day, otherwise the number
 * of days to go. The one overdue rule for the admin's Payouts and the
 * seller's Sale details (ADR 0023); the stored `dueAt` is unchanged.
 *
 * @param dueAt - When the payout is due (ms)
 * @param now - The clock (ms)
 * @returns The state
 */
export function dueState(dueAt: number, now: number): DueState {
  const days = sastDayIndex(dueAt) - sastDayIndex(now);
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

/** Field errors of the Mark paid form. */
export interface MarkPaidErrors {
  date?: string;
  reference?: string;
}

/**
 * Checks the Mark paid form with the server's own rule (`checkPaidOn`): a
 * real date from the day the buyer's payment was confirmed up to today
 * (SAST), and a reference of 1 to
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
  switch (checkPaidOn(form.date, form.confirmedAt, form.now)) {
    case "invalid":
      errors.date = "Choose the date of the transfer.";
      break;
    case "future":
      errors.date = "The date can't be in the future.";
      break;
    case "before":
      errors.date = "The date can't be before the buyer's payment.";
      break;
    case "ok":
      break;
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
export type FinanceTabValue =
  "overview" | "payouts" | "accounting" | "invoices";

/**
 * Reads the Finance tab from the URL; anything unknown is Overview.
 *
 * @param raw - The `tab` search parameter
 * @returns The tab
 */
export function parseFinanceTab(raw: string | null): FinanceTabValue {
  return raw === "payouts" || raw === "accounting" || raw === "invoices"
    ? raw
    : "overview";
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
