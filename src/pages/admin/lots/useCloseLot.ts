import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import { toast } from "sonner";

import { formatCurrency } from "@/lib/currency";
import type { AdminLotSummary } from "@/types/auction";

/**
 * State and handlers for closing a lot early.
 * @returns The lot awaiting confirmation, the closing flag and handlers.
 */
export function useCloseLot() {
  const [closingAuction, setClosingAuction] = useState<AdminLotSummary | null>(
    null
  );
  const [isClosing, setIsClosing] = useState(false);

  const closeLotEarly = useMutation(
    api.auctions.mutations.publish.closeLotEarly
  );

  /**
   * Opens the confirmation dialog to force end a lot.
   * @param auction - The lot to close early
   */
  const handleForceEnd = (auction: AdminLotSummary): void => {
    setClosingAuction(auction);
  };

  /**
   * Closes the lot early after user confirmation.
   * Calls the backend mutation and shows appropriate toast feedback.
   * @param e - The click event to prevent automatic dialog close
   */
  const handleCloseAuction = async (e: React.MouseEvent): Promise<void> => {
    e.preventDefault();
    if (!closingAuction) return;

    setIsClosing(true);
    try {
      const result = await closeLotEarly({ lotId: closingAuction._id });

      if (result.success) {
        if (
          result.finalStatus === "sold" &&
          result.winnerId &&
          result.winningAmount !== undefined
        ) {
          toast.success(
            `Lot closed successfully. Awarded to highest bidder for ${formatCurrency(result.winningAmount)}`
          );
        } else if (result.finalStatus === "pending_review") {
          toast.info("Lot moved to admin review to check the bids.");
        } else if (result.finalStatus === "under_consideration") {
          toast.success(
            "Lot closed. Reserve price not met—the seller has 48 hours to accept the top bid"
          );
        } else {
          toast.success("Lot closed with no bids—marked as unsold");
        }
      } else {
        toast.error(result.error ?? "Failed to close lot");
      }
    } catch {
      toast.error("Network error—please try again");
    } finally {
      setIsClosing(false);
      setClosingAuction(null);
    }
  };

  return {
    closingAuction,
    setClosingAuction,
    isClosing,
    handleForceEnd,
    handleCloseAuction,
  };
}
