import type React from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { formatCurrency } from "@/lib/currency";
import type { AdminLotSummary } from "@/types/auction";

import { effectiveLotEndTime, formatTimeRemaining } from "./lotTime";

/** Props for {@link CloseLotDialog}. */
interface CloseLotDialogProps {
  closingAuction: AdminLotSummary | null;
  isClosing: boolean;
  setClosingAuction: (lot: AdminLotSummary | null) => void;
  handleCloseAuction: (e: React.MouseEvent) => Promise<void>;
}

/**
 * Confirmation dialog shown before a lot is closed early.
 * @param props - Component props.
 * @param props.closingAuction - Lot awaiting confirmation, or null when closed.
 * @param props.isClosing - Whether the close request is running.
 * @param props.setClosingAuction - Sets or clears the lot awaiting confirmation.
 * @param props.handleCloseAuction - Confirms the early close.
 * @returns The dialog element.
 */
export function CloseLotDialog({
  closingAuction,
  isClosing,
  setClosingAuction,
  handleCloseAuction,
}: CloseLotDialogProps) {
  return (
    <AlertDialog
      open={!!closingAuction}
      onOpenChange={(open) => {
        if (isClosing) return;
        if (!open) setClosingAuction(null);
      }}
    >
      <AlertDialogContent className="rounded-md border">
        <AlertDialogHeader>
          <AlertDialogTitle className="font-semibold">
            Close Lot Early?
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="font-medium text-sm">
              {closingAuction && (
                <div className="space-y-3 mt-2">
                  <div className="font-bold text-foreground">
                    {closingAuction.title}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                    <div>
                      <span className="text-muted-foreground">
                        Current Bid:
                      </span>
                      <div className="font-bold text-primary">
                        {formatCurrency(closingAuction.currentPrice)}
                      </div>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Reserve:</span>
                      <div className="font-bold">
                        {formatCurrency(closingAuction.reservePrice)}{" "}
                        {closingAuction.currentPrice >=
                        closingAuction.reservePrice ? (
                          <span className="text-success">✓ Met</span>
                        ) : (
                          <span className="text-destructive">✗ Not Met</span>
                        )}
                      </div>
                    </div>
                  </div>
                  {effectiveLotEndTime(closingAuction) !== undefined && (
                    <div className="text-sm">
                      <span className="text-muted-foreground">
                        Time Remaining:
                      </span>{" "}
                      <span className="font-bold">
                        {formatTimeRemaining(
                          effectiveLotEndTime(closingAuction) ?? 0
                        )}
                      </span>
                    </div>
                  )}
                  <div className="pt-2 border-t text-warning text-sm font-medium">
                    ⚠️ This action will immediately close the lot. If the
                    reserve price is met, the highest bidder will be awarded the
                    item. If not met, the seller gets 48 hours to accept the top
                    bid; with no bids the lot is marked as unsold.
                  </div>
                </div>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel
            className="rounded-md border font-medium text-xs"
            disabled={isClosing}
          >
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={handleCloseAuction}
            disabled={isClosing}
            className="rounded-md bg-destructive text-destructive-foreground dark:hover:bg-destructive/90 font-semibold text-xs"
          >
            {isClosing ? <LoadingIndicator size="sm" className="mr-2" /> : null}
            Close Lot
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
