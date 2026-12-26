/**
 * Who leads a lot in its current sale, and whether anyone has bid in it.
 */

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { findIndexedWinningBid } from "../auctions/settlement/ranking";
import { outranksBid } from "./bidRank";

/** Most valid bids compared to find the leader of a lot with no sale stamp. */
const UNSTAMPED_LEADER_SCAN_LIMIT = 50;

/**
 * The leading valid bid on a lot in its current sale, ranked as settlement
 * ranks it ({@link outranksBid}). A lot with a sale stamp reads only that
 * sale's bids, so a higher bid from an earlier sale after a relist is ignored.
 * A lot with no stamp (from before sale tagging) compares its highest valid
 * bids, at most {@link UNSTAMPED_LEADER_SCAN_LIMIT}.
 *
 * @param ctx - Query or mutation context
 * @param lot - The lot
 * @returns The leading bid, or undefined when there is no valid bid
 */
export async function currentSaleLeadingBid(
  ctx: QueryCtx,
  lot: Pick<Doc<"lots">, "_id" | "saleAssignedAt">
): Promise<Doc<"bids"> | undefined> {
  if (lot.saleAssignedAt !== undefined) {
    return await findIndexedWinningBid(
      ctx,
      lot._id,
      lot.saleAssignedAt,
      "valid"
    );
  }
  const bids = await ctx.db
    .query("bids")
    .withIndex("by_lot_amount", (q) => q.eq("lotId", lot._id))
    .order("desc")
    .filter((q) => q.neq(q.field("status"), "voided"))
    .take(UNSTAMPED_LEADER_SCAN_LIMIT);
  if (bids.length === 0) return undefined;
  return bids.reduce((best, bid) => (outranksBid(bid, best) ? bid : best));
}

/**
 * Whether anyone has bid on a lot in its current sale, voided bids included.
 * A lot with no stamp (from before sale tagging) counts all its bids.
 *
 * @param ctx - Query or mutation context
 * @param lot - The lot
 * @returns True when the current sale has a bid
 */
export async function hasCurrentSaleBid(
  ctx: QueryCtx,
  lot: Pick<Doc<"lots">, "_id" | "saleAssignedAt">
): Promise<boolean> {
  const bid = await ctx.db
    .query("bids")
    .withIndex("by_lotId_and_saleAssignedAt", (q) =>
      q.eq("lotId", lot._id).eq("saleAssignedAt", lot.saleAssignedAt)
    )
    .first();
  return bid !== null;
}
