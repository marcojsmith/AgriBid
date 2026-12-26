/**
 * The bids a lot's public history lists. Shared with the lot detail, which
 * says how many rows to hold while the history loads.
 */

import { LOT_BID_HISTORY_LIMIT } from "../constants";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { isCurrentSaleBid } from "./bidRank";

/** Newest bids looked through for the rows shown, voided ones included. */
const BID_HISTORY_SCAN_LIMIT = LOT_BID_HISTORY_LIMIT * 2;

/**
 * The newest bids of the lot's latest sale that were not voided, newest first.
 * Stops reading at one more than asked for, so the caller can tell whether there
 * are others, and after {@link BID_HISTORY_SCAN_LIMIT} bids at most.
 *
 * @param ctx - Query context
 * @param lot - The lot
 * @param limit - Most rows the caller will show
 * @returns At most `limit + 1` bids
 */
export async function newestValidBids(
  ctx: QueryCtx,
  lot: Pick<Doc<"lots">, "_id" | "saleAssignedAt">,
  limit: number
): Promise<Doc<"bids">[]> {
  const newest = ctx.db
    .query("bids")
    .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
    .order("desc");
  const found: Doc<"bids">[] = [];
  let scanned = 0;
  for await (const bid of newest) {
    // Newest first, so every bid from here on is from an earlier sale.
    if (!isCurrentSaleBid(bid, lot)) break;
    scanned++;
    if (bid.status !== "voided") found.push(bid);
    if (found.length > limit || scanned === BID_HISTORY_SCAN_LIMIT) break;
  }
  return found;
}
