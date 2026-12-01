import type { ReactNode } from "react";

import { formatRand, formatRandCents } from "@/lib/currency";
import { cn } from "@/lib/utils";

/** One line of an itemised amount. */
export interface AmountRow {
  label: ReactNode;
  /** In rand; shown without cents. */
  amount: number;
  /** A deduction: shown as "−R 4 160". */
  deduct?: boolean;
}

interface AmountRowsProps {
  rows: readonly AmountRow[];
  /** The result line under a rule ("You receive"). */
  total?: { label: ReactNode; amount: number };
  /** Show cents when an amount has some (seller payouts). Default whole rand. */
  cents?: boolean;
  className?: string;
}

/** U+2212, so a deduction reads as a real minus sign. */
const MINUS = "−";

/**
 * The text of an amount, with a minus sign for a deduction.
 *
 * @param row - The row
 * @param format - Whole rand, or rand with cents when there are some
 * @returns The text
 */
function amountText(
  row: AmountRow,
  format: (amount: number) => string
): string {
  return row.deduct
    ? `${MINUS}${format(Math.abs(row.amount))}`
    : format(row.amount);
}

/**
 * An itemised amount as a definition list: the label left (15px), the amount
 * right (15px/700, tabular), and an optional total under a 1px rule (16px/700).
 * Use it for the seller payout ("Sale price, Commission (8%), VAT on
 * commission, You receive") and other statements of a few lines.
 *
 * @param props - Component props
 * @param props.rows - The lines
 * @param props.total - The result line
 * @param props.cents - Show cents when an amount has some
 * @param props.className - Extra classes merged onto the list
 * @returns The list
 */
export function AmountRows({
  rows,
  total,
  cents = false,
  className,
}: AmountRowsProps) {
  const format = cents ? formatRandCents : formatRand;
  return (
    <dl data-slot="amount-rows" className={cn("text-body", className)}>
      {rows.map((row, index) => (
        <div
          key={index}
          className="flex items-baseline justify-between gap-4 py-2"
        >
          <dt>{row.label}</dt>
          <dd className="num font-bold whitespace-nowrap">
            {amountText(row, format)}
          </dd>
        </div>
      ))}
      {total ? (
        <div className="flex items-baseline justify-between gap-4 border-t border-border pt-3 pb-1 text-lg font-bold">
          <dt className="font-bold">{total.label}</dt>
          <dd className="num whitespace-nowrap">{format(total.amount)}</dd>
        </div>
      ) : null}
    </dl>
  );
}
