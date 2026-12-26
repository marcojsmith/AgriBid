import { v, ConvexError } from "convex/values";

import { mutation } from "../../_generated/server";
import type { MutationCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { requireCanBid } from "../../lib/bidGuard";
import { ensureWatching } from "../../lib/watching";
import { lotCloseTime } from "../../lib/lotClose";
import { logActivity } from "../../userActivity";
import { notifyOutbidWatcher } from "../../watchAlerts";
import { notify, saleScope } from "../../lib/notify";
import { currentSaleLeadingBid } from "../../lib/saleLeader";
import { handleNewBid } from "../proxy_bidding";
import { MAX_BID_AMOUNT } from "../../constants";

/**
 * Minimum time between consecutive bids from the same user (issue #283).
 * Prevents bid spam / runaway function-call costs.
 */
export const BID_COOLDOWN_MS = 1000;

/**
 * Keeps the seller's single "New top bid" notice for an open lot up to date,
 * marking it unread, and sends "Reserve met" the first time the top bid meets
 * a set reserve. Both are in-app only (the seller's push policy).
 *
 * @param ctx - The mutation context
 * @param lot - The open lot, as it was before the bid
 * @param amount - The new top bid
 */
export async function notifyTopBid(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  amount: number
): Promise<void> {
  const target = { type: "lot" as const, lotId: lot._id };
  const snapshot = { lotTitle: lot.title, lotNumber: lot.lotNumber, amount };
  await notify(ctx, {
    recipientId: lot.sellerId,
    kind: "sellerNewTopBid",
    target,
    snapshot,
    eventKey: `top-bid:${lot._id}:${saleScope(lot.auctionId)}`,
    onExisting: "refresh",
    push: false,
  });
  if (lot.reservePrice > 0 && amount >= lot.reservePrice) {
    await notify(ctx, {
      recipientId: lot.sellerId,
      kind: "sellerReserveMet",
      target,
      snapshot,
      eventKey: `reserve-met:${lot._id}:${saleScope(lot.auctionId)}`,
      push: false,
    });
  }
}

/**
 * Handler for placing a bid.
 * @param ctx - Mutation context
 * @param args - Arguments for placing a bid
 * @param args.lotId - The ID of the lot being bid on
 * @param args.amount - The bid amount
 * @param args.maxBid - Optional maximum bid for proxy bidding
 * @returns The result of the bid placement
 */
export const placeBidHandler = async (
  ctx: MutationCtx,
  args: {
    lotId: Id<"lots">;
    amount: number;
    maxBid?: number;
  }
) => {
  // Documents approved and, when the deposit setting is on, deposit received.
  const { userId } = await requireCanBid(ctx);

  // Per-user cooldown check (issue #283). Must happen before handleNewBid so
  // a rejected bid never consumes the cooldown window.
  const now = Date.now();
  const cooldown = await ctx.db
    .query("bidCooldowns")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  if (cooldown && now - cooldown.lastBidAt < BID_COOLDOWN_MS) {
    const elapsed = now - cooldown.lastBidAt;
    const remainingMs = BID_COOLDOWN_MS - elapsed;
    const remainingSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
    throw new ConvexError(
      `You're bidding too fast. Please wait ${String(remainingSeconds)} second${remainingSeconds === 1 ? "" : "s"} and try again.`
    );
  }

  // Upper bound on bid amounts prevents overflow in fee calculations.
  if (args.amount > MAX_BID_AMOUNT) {
    throw new ConvexError(
      `Bid amount exceeds the maximum allowed (R${MAX_BID_AMOUNT.toLocaleString("en-ZA")}).`
    );
  }
  if (args.maxBid !== undefined && args.maxBid > MAX_BID_AMOUNT) {
    throw new ConvexError(
      `Maximum bid exceeds the limit (R${MAX_BID_AMOUNT.toLocaleString("en-ZA")}).`
    );
  }

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) throw new ConvexError("Lot not found");

  // Only an open (`assigned`) lot takes bids: after an early close the sale
  // window can still be running while the lot is settled or under consideration.
  if (lot.status !== "assigned") {
    throw new ConvexError("This lot is no longer open for bidding");
  }

  // A lot can only be bid on while assigned to a published auction.
  if (lot.auctionId === undefined) {
    throw new ConvexError("Lot is not assigned to an auction");
  }

  const auction = await ctx.db.get("auctions", lot.auctionId);
  if (!auction) throw new ConvexError("Auction not found");
  if (auction.status !== "published") {
    throw new ConvexError("Auction not active");
  }

  // Reject bids placed before the auction's scheduled start (issue #296).
  if (auction.startTime > Date.now()) {
    throw new ConvexError("Auction has not started");
  }

  // Prevent sellers from bidding on their own lot
  if (lot.sellerId === userId) {
    throw new ConvexError("Sellers cannot bid on their own lot");
  }

  // A staggered close or an anti-snipe extension puts the lot's own end past
  // the auction window.
  if (lotCloseTime(lot, auction) <= Date.now()) {
    throw new ConvexError("Auction ended");
  }

  const previousLeader = (await currentSaleLeadingBid(ctx, lot)) ?? null;

  // Use handleNewBid for all bidding logic (including proxy and regular)
  const result = await handleNewBid(
    ctx,
    args.lotId,
    userId,
    args.amount,
    args.maxBid,
    { lot, sale: auction, previousLeader }
  );

  // Outbid alert: compare the leader before and after, which also covers a
  // proxy counter-bid that keeps the previous leader on top.
  const newLeader = await currentSaleLeadingBid(ctx, lot);
  if (newLeader) {
    await notifyOutbidWatcher(ctx, {
      lot,
      previousLeaderId: previousLeader?.bidderId,
      newLeaderId: newLeader.bidderId,
      bidderId: userId,
      amount: newLeader.amount,
    });
    await notifyTopBid(ctx, lot, newLeader.amount);
  }

  // Record the cooldown only after the bid succeeds, so a rejected bid
  // (e.g. "Auction ended") doesn't consume the cooldown window.
  if (cooldown) {
    await ctx.db.patch("bidCooldowns", cooldown._id, { lastBidAt: now });
  } else {
    await ctx.db.insert("bidCooldowns", { userId, lastBidAt: now });
  }

  // handleNewBid throws on any validation failure, so a resolved result
  // always represents a recorded bid and is safe to log.
  await logActivity(ctx, {
    userId,
    type: "bid_placed",
    description: `Bid placed: R${args.amount.toLocaleString("en-ZA")}`,
    relatedId: args.lotId,
  });

  // Bidding on a lot watches it, so outbid and closing alerts reach the bidder.
  // Only the caller: proxy counter-bids placed for others never come through here.
  await ensureWatching(ctx, userId, args.lotId);

  return {
    success: result.success,
    nextBidAmount: result.nextBidAmount,
    isProxyBid: result.isProxyBid,
    proxyBidActive: result.proxyBidActive,
    confirmedMaxBid: result.confirmedMaxBid,
  };
};

/**
 * Mutation to place a bid on an auction.
 */
export const placeBid = mutation({
  args: {
    lotId: v.id("lots"),
    amount: v.number(),
    maxBid: v.optional(v.number()), // Optional max bid for proxy bidding
  },
  returns: v.object({
    success: v.boolean(),
    nextBidAmount: v.optional(v.union(v.number(), v.null())), // Next bid amount if proxy bidding is active
    isProxyBid: v.boolean(), // Whether this bid was placed via proxy
    proxyBidActive: v.boolean(), // Whether the caller's proxy bid is active
    confirmedMaxBid: v.optional(v.number()), // The maximum bid amount confirmed by the server
  }),
  handler: placeBidHandler,
});
