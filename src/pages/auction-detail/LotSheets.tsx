import type { ComponentProps } from "react";

import { ConfirmBidSheet } from "@/components/ds/ConfirmBidSheet";
import { FeesRulesSheet } from "@/components/ds/FeesRulesSheet";
import { PermissionPrompt } from "@/components/ds/PermissionPrompt";
import { TransportQuoteSheet } from "@/components/ds/TransportQuoteSheet";
import type { LotBidFlow } from "@/hooks/useLotBid";
import type { useTransportQuote } from "@/hooks/useTransportQuote";
import { confirmBreakdown, lotLabel } from "@/lib/lotPage";

import type { LotDetail } from "./types";

/** Props for {@link LotSheets}. */
interface LotSheetsProps {
  lot: LotDetail;
  title: string;
  place: string;
  bid: LotBidFlow;
  transport: ReturnType<typeof useTransportQuote>;
  feesOpen: boolean;
  onFeesOpenChange: (open: boolean) => void;
  premium: number;
  vatRatePct: number;
  deposit: ComponentProps<typeof FeesRulesSheet>["deposit"];
  minimum: number;
  promptProps: ComponentProps<typeof PermissionPrompt>;
}

/**
 * The lot page's sheets and prompts: confirm bid, transport quote, fees and
 * rules, and the notification permission prompt.
 *
 * @param props - Component props
 * @param props.lot - The lot
 * @param props.title - The lot's display title
 * @param props.place - Where the lot stands
 * @param props.bid - The bid flow
 * @param props.transport - The transport quote state
 * @param props.feesOpen - The fees sheet is open
 * @param props.onFeesOpenChange - Opens or closes the fees sheet
 * @param props.premium - Buyer's premium, as a percentage
 * @param props.vatRatePct - VAT rate, as a percentage
 * @param props.deposit - Deposit terms, when the deposit is on
 * @param props.minimum - The next minimum bid
 * @param props.promptProps - Props of the notification permission prompt
 * @returns The sheets
 */
export function LotSheets({
  lot,
  title,
  place,
  bid,
  transport,
  feesOpen,
  onFeesOpenChange,
  premium,
  vatRatePct,
  deposit,
  minimum,
  promptProps,
}: LotSheetsProps) {
  const breakdown = confirmBreakdown({
    bid: bid.confirmAmount,
    premiumFraction: lot.buyerPremiumFraction,
    fixedFees: lot.buyerFixedFees,
    vatRatePct,
  });

  return (
    <>
      <ConfirmBidSheet
        open={bid.confirmOpen}
        onOpenChange={(open) => {
          if (!open) bid.closeConfirm();
        }}
        lotLabel={lotLabel(title, lot.lotNumber)}
        breakdown={breakdown}
        onConfirm={() => {
          void bid.confirm();
        }}
        onReviseBid={bid.reviseBid}
        busy={bid.busy}
        error={bid.error}
      />
      <TransportQuoteSheet
        {...transport.sheetProps}
        lot={{
          label: lotLabel(title, lot.lotNumber),
          place,
        }}
      />
      <FeesRulesSheet
        open={feesOpen}
        onOpenChange={onFeesOpenChange}
        premiumPct={premium}
        fixedFees={lot.buyerFixedFees}
        vatRatePct={vatRatePct}
        deposit={deposit}
        exampleBid={minimum}
      />
      <PermissionPrompt {...promptProps} />
    </>
  );
}
