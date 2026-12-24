import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/**
 * Queues the saved-search alerts for lots that have just become public in a
 * sale (ADR 0050). Matching runs after this mutation; an error here is logged
 * and never fails the publication.
 *
 * @param ctx - Mutation context
 * @param auctionId - The published sale
 * @param lotId - The one lot added to it; omit for the whole sale
 */
export async function scheduleSavedSearchAlerts(
  ctx: MutationCtx,
  auctionId: Id<"auctions">,
  lotId?: Id<"lots">
): Promise<void> {
  try {
    await ctx.scheduler.runAfter(0, internal.savedSearchAlerts.matchSale, {
      auctionId,
      ...(lotId !== undefined && { lotId }),
      eventAt: Date.now(),
      cursor: null,
    });
  } catch (error) {
    console.error("Could not queue saved search alerts", error);
  }
}
