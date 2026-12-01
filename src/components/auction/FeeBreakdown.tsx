import React from "react";
import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { Receipt, Users, Building2 } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useVatRate } from "@/hooks/useVatRate";
import { formatCurrency, formatRand, formatRandCents } from "@/lib/currency";
import { calculateBuyerTotal, calculateSellerPayout } from "@/lib/vat";

/**
 * Component displaying fee breakdown for auction participants.
 * @param lotId - The ID of the lot
 * @param isWinner - Whether the user won the lot
 * @param isSeller - Whether the user is the seller
 * @param hammerPrice - The winning bid; enables the VAT, total and payout rows
 */
interface FeeBreakdownProps {
  lotId: Id<"lots"> | undefined;
  isWinner: boolean;
  isSeller: boolean;
  hammerPrice?: number;
}

/**
 * Displays the fee breakdown for a sold lot to the winner or seller.
 *
 * When `hammerPrice` and the VAT rate are known, the buyer section also shows
 * VAT on the buyer fees and an estimated total, and the seller section shows
 * VAT on the seller fees and the payout. VAT is charged on AgriBid's fees
 * only, never on the hammer price (ADR 0017).
 * @param props - The component props.
 * @param props.lotId - The ID of the lot.
 * @param props.isWinner - Whether the user is the lot winner.
 * @param props.isSeller - Whether the user is the lot seller.
 * @param props.hammerPrice - The winning bid, when known.
 * @returns The FeeBreakdown React component or null if no fees.
 */
export function FeeBreakdown({
  lotId,
  isWinner,
  isSeller,
  hammerPrice,
}: FeeBreakdownProps): React.JSX.Element | null {
  const vatRatePct = useVatRate();
  const fees = useQuery(
    api.admin.getLotFeesForUser,
    lotId ? { lotId } : "skip"
  );

  if (!fees) {
    return null;
  }

  // A winner always gets the VAT estimate once the price and rate are known,
  // even when no buyer fee applies (premium 0).
  const showBuyerFees =
    isWinner &&
    (fees.buyerFees.length > 0 ||
      (hammerPrice !== undefined && vatRatePct !== undefined));
  const showSellerFees = isSeller && fees.sellerFees.length > 0;

  if (!showBuyerFees && !showSellerFees) {
    return null;
  }

  const totalBuyerFees = fees.buyerFees.reduce(
    (sum, f) => sum + f.calculatedAmount,
    0
  );
  const totalSellerFees = fees.sellerFees.reduce(
    (sum, f) => sum + f.calculatedAmount,
    0
  );

  // Round each fee first and sum the rounded values, so the rows shown with an
  // estimate always add up to "Total fees".
  const roundedBuyerFees = fees.buyerFees.map((f) =>
    Math.round(f.calculatedAmount)
  );
  const estimate =
    isWinner && hammerPrice !== undefined && vatRatePct !== undefined
      ? calculateBuyerTotal({
          bid: hammerPrice,
          premium: roundedBuyerFees.reduce((sum, n) => sum + n, 0),
          vatRatePct,
        })
      : null;
  // The seller's side is in cents, as the payout record is (ADR 0023).
  const payout =
    isSeller && hammerPrice !== undefined && vatRatePct !== undefined
      ? calculateSellerPayout({
          salePrice: hammerPrice,
          commission: fees.sellerFees.reduce(
            (sum, f) => sum + f.calculatedAmount,
            0
          ),
          vatRatePct,
        })
      : null;

  return (
    <Card className="border border-primary/20">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Receipt className="h-4 w-4" />
          Fee Breakdown
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {showBuyerFees && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground font-medium">
              <Users className="h-3 w-3" />
              Your Fees (as Buyer)
            </div>
            <div className="space-y-1">
              {/* With an estimate every row is whole rand so the lines add up. */}
              {estimate && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Hammer price</span>
                  <span className="font-medium">
                    {formatRand(estimate.bid)}
                  </span>
                </div>
              )}
              {fees.buyerFees.map((fee) => (
                <div key={fee.feeName} className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{fee.feeName}</span>
                  <span className="font-medium">
                    {estimate
                      ? formatRand(Math.round(fee.calculatedAmount))
                      : formatCurrency(fee.calculatedAmount)}
                  </span>
                </div>
              ))}
              <div className="flex justify-between text-sm font-bold border-t pt-1">
                <span>{estimate ? "Total fees" : "Total"}</span>
                <span>
                  {estimate
                    ? formatRand(estimate.premium)
                    : formatCurrency(totalBuyerFees)}
                </span>
              </div>
              {estimate && vatRatePct !== undefined && (
                <>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">
                      VAT ({vatRatePct}% on fees)
                    </span>
                    <span className="font-medium">
                      {formatRand(estimate.vat)}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm font-bold border-t pt-1">
                    <span>Estimated total incl. VAT</span>
                    <span>{formatRand(estimate.total)}</span>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {showSellerFees && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground font-medium">
              <Building2 className="h-3 w-3" />
              Your Fees (as Seller)
            </div>
            <div className="space-y-1">
              {/* With a payout every row is to the cent so the lines add up. */}
              {payout && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Sale price</span>
                  <span className="font-medium">
                    {formatRandCents(payout.salePrice)}
                  </span>
                </div>
              )}
              {fees.sellerFees.map((fee) => (
                <div key={fee.feeName} className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{fee.feeName}</span>
                  <span className="font-medium">
                    {payout
                      ? formatRandCents(fee.calculatedAmount)
                      : formatCurrency(fee.calculatedAmount)}
                  </span>
                </div>
              ))}
              <div className="flex justify-between text-sm font-bold border-t pt-1">
                <span>{payout ? "Total fees" : "Total"}</span>
                <span>
                  {payout
                    ? formatRandCents(payout.commission)
                    : formatCurrency(totalSellerFees)}
                </span>
              </div>
              {payout && vatRatePct !== undefined && (
                <>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">
                      VAT ({vatRatePct}% on fees)
                    </span>
                    <span className="font-medium">
                      {formatRandCents(payout.vat)}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm font-bold border-t pt-1">
                    <span>Your payout</span>
                    <span>{formatRandCents(payout.payout)}</span>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
