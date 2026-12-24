/**
 * The stored "Bidder N" number of each bidder on a lot (ADR 0038). The number
 * is the bidder's place in first-bid order, voided bids included, and nothing
 * in it comes from the user id.
 *
 * A lot is numbered from its first bid or not at all: a lot that already had
 * bids without numbers stores none, and its history is numbered from the bids.
 */

import type { WithoutSystemFields } from "convex/server";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * Finds a bidder's row on a lot.
 *
 * @param ctx - Query context
 * @param lotId - The lot
 * @param bidderId - The bidder
 * @returns The row, or null
 */
async function findRow(
  ctx: QueryCtx,
  lotId: Id<"lots">,
  bidderId: string
): Promise<Doc<"lotBidders"> | null> {
  return await ctx.db
    .query("lotBidders")
    .withIndex("by_lotId_and_bidderId", (q) =>
      q.eq("lotId", lotId).eq("bidderId", bidderId)
    )
    .unique();
}

/**
 * Inserts a bid and, in the same transaction, gives its bidder a number on the
 * lot if they have none. Every bid must be written through this. Two bids at
 * once cannot take one number: both read the lot's highest number, so Convex
 * retries the second.
 *
 * @param ctx - Mutation context
 * @param bid - The bid row
 */
export async function insertBid(
  ctx: MutationCtx,
  bid: WithoutSystemFields<Doc<"bids">>
): Promise<void> {
  const { lotId, bidderId } = bid;
  if (!(await findRow(ctx, lotId, bidderId))) {
    const last = await ctx.db
      .query("lotBidders")
      .withIndex("by_lotId_and_number", (q) => q.eq("lotId", lotId))
      .order("desc")
      .first();
    const unnumberedLot =
      !last &&
      (await ctx.db
        .query("bids")
        .withIndex("by_lot", (q) => q.eq("lotId", lotId))
        .first()) !== null;
    if (!unnumberedLot) {
      await ctx.db.insert("lotBidders", {
        lotId,
        bidderId,
        number: (last?.number ?? 0) + 1,
      });
    }
  }
  await ctx.db.insert("bids", bid);
}

/**
 * The stored numbers of some of a lot's bidders.
 *
 * @param ctx - Query context
 * @param lotId - The lot
 * @param bidderIds - The bidders to look up
 * @returns Map of bidder id to number, or null when any of them has none
 */
export async function getStoredBidderNumbers(
  ctx: QueryCtx,
  lotId: Id<"lots">,
  bidderIds: Iterable<string>
): Promise<Map<string, number> | null> {
  const numbers = new Map<string, number>();
  for (const bidderId of bidderIds) {
    const row = await findRow(ctx, lotId, bidderId);
    if (!row) return null;
    numbers.set(bidderId, row.number);
  }
  return numbers;
}

/**
 * Deletes a lot's numbers. Call it wherever a lot or any of its bids is
 * deleted: the history numbers the bids that are left, so kept rows would no
 * longer match them.
 *
 * @param ctx - Mutation context
 * @param lotId - The lot
 */
export async function clearBidderNumbers(
  ctx: MutationCtx,
  lotId: Id<"lots">
): Promise<void> {
  // One row per bidder on the lot.
  const rows = await ctx.db
    .query("lotBidders")
    .withIndex("by_lotId_and_number", (q) => q.eq("lotId", lotId))
    .collect();
  for (const row of rows) await ctx.db.delete("lotBidders", row._id);
}
