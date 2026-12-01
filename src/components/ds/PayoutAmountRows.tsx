import { AmountRows } from "@/components/ds/AmountRows";
import { payoutAmountRows, type PayoutAmounts } from "@/lib/payouts";

interface PayoutAmountRowsProps {
  /** The payout snapshot. */
  payout: PayoutAmounts;
  /** The result line: "You receive" (seller) or "Seller receives" (admin). */
  totalLabel: string;
  className?: string;
}

/**
 * A seller payout as amount rows: Sale price, − Commission (8%), − VAT on
 * commission (15%), then the net under a rule, with cents when there are
 * some. The seller's Sale details and
 * the admin's Payouts both render it from the same snapshot, so "You receive"
 * and "Seller receives" are always the same figure.
 *
 * @param props - Component props
 * @param props.payout - The payout snapshot
 * @param props.totalLabel - The label of the net line
 * @param props.className - Extra classes merged onto the list
 * @returns The rows
 */
export function PayoutAmountRows({
  payout,
  totalLabel,
  className,
}: PayoutAmountRowsProps) {
  return (
    <AmountRows
      cents
      className={className}
      rows={payoutAmountRows(payout)}
      total={{ label: totalLabel, amount: payout.payout }}
    />
  );
}
