import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import { toast } from "sonner";

import { getErrorMessage } from "@/lib/utils";
import type { Province } from "@/lib/provinces";
import type { AdminLotSummary } from "@/types/auction";

import type { LotEditChanges } from "../dialogs/LotSpecsDialog";

/**
 * State and save handlers for the province and specs dialogs.
 * @returns The lot being edited in each dialog, saving flags and handlers.
 */
export function useLotEditing() {
  const [provinceLot, setProvinceLot] = useState<AdminLotSummary | null>(null);
  const [isSavingProvince, setIsSavingProvince] = useState(false);
  const adminUpdateLot = useMutation(api.auctions.adminUpdateLot);

  /**
   * Saves the chosen province for the lot being edited, or clears it.
   * @param province - The new province, or `null` to remove the lot's province.
   */
  const handleSaveProvince = async (
    province: Province | null
  ): Promise<void> => {
    if (!provinceLot) return;
    setIsSavingProvince(true);
    try {
      await adminUpdateLot({
        lotId: provinceLot._id,
        updates: province ? { province } : { clearProvince: true },
      });
      toast.success(province ? "Lot province updated" : "Lot province cleared");
      setProvinceLot(null);
    } catch (err) {
      console.error("Failed to update lot province:", err);
      toast.error("Failed to update province");
    } finally {
      setIsSavingProvince(false);
    }
  };

  const [specsLot, setSpecsLot] = useState<AdminLotSummary | null>(null);
  const [isSavingSpecs, setIsSavingSpecs] = useState(false);

  /**
   * Saves the changed specs and photo angles for the lot being edited.
   * @param changes - The values to store or clear.
   */
  const handleSaveSpecs = async (changes: LotEditChanges): Promise<void> => {
    if (!specsLot) return;
    setIsSavingSpecs(true);
    try {
      await adminUpdateLot({ lotId: specsLot._id, updates: changes });
      toast.success("Lot specs updated");
      setSpecsLot(null);
    } catch (err) {
      console.error("Failed to update lot specs:", err);
      toast.error(getErrorMessage(err, "Failed to update specs"));
    } finally {
      setIsSavingSpecs(false);
    }
  };

  return {
    provinceLot,
    setProvinceLot,
    isSavingProvince,
    handleSaveProvince,
    specsLot,
    setSpecsLot,
    isSavingSpecs,
    handleSaveSpecs,
  };
}
