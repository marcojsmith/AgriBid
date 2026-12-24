/**
 * The bids a lot's public history lists. Shared with the lot detail, which
 * says how many rows to hold while the history loads.
 */

import { LOT_BID_HISTORY_LIMIT } from "../constants";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** Newest bids looked through for the rows shown, voided ones included. */
const BID_HISTORY_SCAN_LIMIT = LOT_BID_HISTORY_LIMIT * 2;

/**
 * The newest bids that were not voided, newest first. Stops reading at one more
 * than asked for, so the caller can tell whether there are others, and after
 * {@link BID_HISTORY_SCAN_LIMIT} bids at most.
 *
 * @param ctx - Query context
 * @param lotId - The lot
 * @param limit - Most rows the caller will show
 * @returns At most `limit + 1` bids
 */
export async function newestValidBids(
  ctx: QueryCtx,
  lotId: Id<"lots">,
  limit: number
): Promise<Doc<"bids">[]> {
  const newest = ctx.db
    .query("bids")
    .withIndex("by_lot", (q) => q.eq("lotId", lotId))
    .order("desc");
  const found: Doc<"bids">[] = [];
  let scanned = 0;
  for await (const bid of newest) {
    scanned++;
    if (bid.status !== "voided") found.push(bid);
    if (found.length > limit || scanned === BID_HISTORY_SCAN_LIMIT) break;
  }
  return found;
}
