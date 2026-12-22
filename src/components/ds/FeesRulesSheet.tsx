import type { ReactNode } from "react";

import { BottomSheet } from "@/components/ds/BottomSheet";
import {
  COLLECTION_WINDOW_DAYS,
  PAY_BY_WINDOW_TEXT,
  softCloseRule,
} from "@/lib/auctionRules";
import { formatRand } from "@/lib/currency";
import {
  DEFAULT_VAT_RATE_PCT,
  calculateBuyerTotal,
  premiumFromRate,
} from "@/lib/vat";

/** The deposit settings, as `getPlatformSettings` returns them. */
export interface DepositSettings {
  enabled: boolean;
  amount: number;
  refundDays: number;
}

interface FeesRulesSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Buyer's premium percentage. */
  premiumPct: number;
  /** Fixed buyer fees in rand, charged before VAT. */
  fixedFees?: number;
  /** VAT percentage. */
  vatRatePct?: number;
  /** Deposit settings; the deposit row and sentence are left out when off. */
  deposit?: DepositSettings;
  /** A bid in rand to work through (the "Example" row). Left out when missing. */
  exampleBid?: number;
}

/**
 * Formats a percentage without a trailing `.0`.
 *
 * @param n - The percentage
 * @returns The text
 */
function pct(n: number): string {
  return String(Number(n.toFixed(2)));
}

/**
 * The "Fees & rules" bottom sheet opened from the cost box: premium, VAT,
 * deposit, payment, collection, closing and reserve, each in one line. The
 * premium, VAT and deposit come from the platform settings; the soft-close
 * minutes come from the backend constant and the payment and collection
 * windows from `lib/auctionRules` (no setting exists for them).
 *
 * @param props - Component props
 * @param props.open - Whether the sheet is open
 * @param props.onOpenChange - Called when the sheet asks to open or close
 * @param props.premiumPct - Buyer's premium percentage
 * @param props.fixedFees - Fixed buyer fees in rand, before VAT
 * @param props.vatRatePct - VAT percentage
 * @param props.deposit - Deposit settings
 * @param props.exampleBid - A bid to work through
 * @returns The sheet
 */
export function FeesRulesSheet({
  open,
  onOpenChange,
  premiumPct,
  fixedFees = 0,
  vatRatePct = DEFAULT_VAT_RATE_PCT,
  deposit,
  exampleBid,
}: FeesRulesSheetProps) {
  const exampleTotal = (bid: number): string =>
    formatRand(
      calculateBuyerTotal({
        bid,
        premium: premiumFromRate(bid, premiumPct / 100) + fixedFees,
        vatRatePct,
      }).total
    );
  const rows: [string, ReactNode][] = [
    ["Buyer's premium", `${pct(premiumPct)}% of the bid`],
    ...(fixedFees > 0
      ? ([["Other buyer fees", formatRand(fixedFees)]] as [string, ReactNode][])
      : []),
    [
      "VAT",
      `${pct(vatRatePct)}% on the premium${fixedFees > 0 ? " and other buyer fees" : ""} only. No VAT is added to the bid`,
    ],
  ];
  if (exampleBid !== undefined) {
    rows.push([
      "Example",
      `${formatRand(exampleBid)} bid → pay ${exampleTotal(exampleBid)}`,
    ]);
  }
  if (deposit?.enabled) {
    rows.push([
      "Registration deposit",
      `${formatRand(deposit.amount)}, refunded within ${String(deposit.refundDays)} working days of your request`,
    ]);
  }
  rows.push(
    [
      "Payment",
      `EFT within ${PAY_BY_WINDOW_TEXT}.${deposit?.enabled ? " Your deposit counts towards payment" : ""}`,
    ],
    [
      "Collection",
      `Within ${String(COLLECTION_WINDOW_DAYS)} days of confirmed payment`,
    ],
    ["Closing", softCloseRule()],
    [
      "Reserve",
      "The seller's minimum price. If bidding ends below it, the seller decides whether to accept the top bid",
    ]
  );
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="Fees & rules">
      <dl className="divide-y divide-border">
        {rows.map(([term, text]) => (
          <div
            key={term}
            className="grid grid-cols-[7.5rem_1fr] gap-x-4 py-3 text-body"
          >
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="num font-medium">{text}</dd>
          </div>
        ))}
      </dl>
      <a
        href="/faq#buyer-fees"
        className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
      >
        See the worked fees example
      </a>
    </BottomSheet>
  );
}
