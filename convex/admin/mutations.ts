/**
 * Admin panel mutation functions.
 *
 * This module consolidates all write/admin mutations:
 * - Bid moderation: voidBid
 * - Support: resolveTicket
 * - Announcements: createAnnouncement
 * - Maintenance: syncLotWinners
 *
 * Re-exports from specialized sub-modules:
 * - kyc.ts: reviewKYC
 * - statistics.ts: initializeCounters
 * - settings.ts: updateSystemConfig, updateGitHubErrorReportingConfig, updatePerformanceConfig, updateSeoSettings, updateBusinessInfo
 * - faq.ts: createFaqItem, updateFaqItem, deleteFaqItem, reorderFaqItems
 */

import { ConvexError, v } from "convex/values";

import { mutation } from "../_generated/server";
import { requireAdmin, getAuthUser, resolveUserId } from "../lib/auth";
import {
  findWinningBid,
  formatNotificationRand,
  rankForSettlement,
  resolveConsideration,
  tryRankForSettlement,
} from "../auctions/internal";
import { notifyBestEffort, saleScope } from "../lib/notify";
import { logAudit, updateCounter } from "../admin_utils";
import { isCurrentSaleBid } from "../lib/bidRank";
import { adjustBidCount } from "../lib/lotCounters";
import { currentSaleLeadingBid } from "../lib/saleLeader";
import { getLotPaymentByLot } from "../lib/lotPayments";
import { sellerResponseTimeValidator } from "../lib/provinces";
import { reconcileBrowseProjection } from "../browseProjection";

// --- Re-export specialized mutation modules ---

export { reviewKYC } from "./kyc";

export { initializeCounters } from "./statistics";

export {
  updateSystemConfig,
  updateGitHubErrorReportingConfig,
  updatePerformanceConfig,
  updateSeoSettings,
  updateBusinessInfo,
  updateVatRate,
} from "./settings";

export {
  createFaqItem,
  updateFaqItem,
  deleteFaqItem,
  reorderFaqItems,
} from "./faq";

export {
  createPlatformFee,
  updatePlatformFee,
  deletePlatformFee,
  reorderPlatformFees,
} from "./fees";

// --- Bid Moderation ---

/**
 * Mark a bid as voided and recalculate lot pricing.
 *
 * - Marks the bid as voided
 * - Recalculates the lot's current price to the next highest valid bid
 * - Reverts to starting price if no valid bids exist
 * - Logs the action for audit
 *
 * Only accessible to admin users.
 */
export const voidBid = mutation({
  args: { bidId: v.id("bids"), reason: v.string() },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);

    const bid = await ctx.db.get("bids", args.bidId);
    if (!bid) throw new Error("Bid not found");
    if (bid.status === "voided") return { success: true };

    await ctx.db.patch("bids", args.bidId, { status: "voided" });

    const lot = await ctx.db.get("lots", bid.lotId);
    if (!lot) throw new Error("Lot not found");
    // The count covers the lot's latest sale only (ADR 0060).
    if (isCurrentSaleBid(bid, lot)) await adjustBidCount(ctx, bid.lotId, -1);

    // A sold lot with a payment record has amounts and a deposit credit built on
    // this bid; changing the winner after the sale is not supported yet. Throwing
    // rolls back the void above.
    if (lot.status === "sold" && (await getLotPaymentByLot(ctx, lot._id))) {
      throw new ConvexError(
        "This lot has a payment record. Voiding bids after sale isn't supported yet."
      );
    }

    // A live sale keeps its lot and its place in the sale whatever the bids
    // say. Its ranking is read without moving the lot. If it cannot be verified,
    // the void is refused: throwing rolls back the bid status, the bid count and
    // the lot's price and winner, so nothing changes.
    const liveRanking =
      lot.status === "assigned"
        ? await tryRankForSettlement(ctx, lot)
        : undefined;
    if (liveRanking?.ok === false) {
      throw new ConvexError(
        `Voiding this bid was refused: the lot is still live in its sale and its bid ranking cannot be verified. ${liveRanking.reason} To end it now, end the lot as Unsold; otherwise wait for settlement review when the sale closes.`
      );
    }
    const ranking =
      lot.status === "under_consideration"
        ? await rankForSettlement(ctx, lot, Date.now())
        : liveRanking;
    if (ranking === null || lot.status === "pending_review") {
      await reconcileBrowseProjection(ctx, lot._id);
      await logAudit(ctx, {
        action: "VOID_BID",
        targetId: args.bidId,
        targetType: "bid",
        details: args.reason,
      });
      return { success: true };
    }
    if (lot.status === "under_consideration") {
      // The seller is deciding on the highest valid bid, not the latest one.
      const top = ranking?.winningBid;
      if (top) {
        await ctx.db.patch("lots", lot._id, {
          currentPrice: top.amount,
          winnerId: top.bidderId,
        });
        if (top.bidderId !== lot.winnerId) {
          // A different bidder is now the one the seller is deciding on.
          await notifyBestEffort(ctx, {
            recipientId: top.bidderId,
            kind: "bidWithSeller",
            target: { type: "lot", lotId: lot._id },
            snapshot: {
              lotTitle: lot.title,
              lotNumber: lot.lotNumber,
              amount: top.amount,
            },
            eventKey: `bid-with-seller:${lot._id}:${saleScope(lot.auctionId)}`,
            message: `${lot.title}: your bid of ${formatNotificationRand(top.amount)} is now the top bid and is with the seller, who has until their deadline to accept it.`,
          });
        }
        await reconcileBrowseProjection(ctx, lot._id);
      } else {
        // Nothing left to accept: close it as not sold.
        await resolveConsideration(
          ctx,
          lot._id,
          "declined",
          {
            kind: "user",
            userId: resolveUserId(admin) ?? admin._id,
            role: "admin",
          },
          Date.now()
        );
      }
      await logAudit(ctx, {
        action: "VOID_BID",
        targetId: args.bidId,
        targetType: "bid",
        details: `Reason: ${args.reason}. Lot under consideration; top bid is now ${top ? String(top.amount) : "none"}`,
      });
      return { success: true };
    }

    const latestValidBid =
      ranking !== undefined
        ? ranking.winningBid
        : lot.saleAssignedAt !== undefined
          ? await findWinningBid(ctx, lot._id, {
              assignedAt: lot.saleAssignedAt,
            })
          : await ctx.db
              .query("bids")
              .withIndex("by_lot", (q) => q.eq("lotId", bid.lotId))
              .order("desc")
              .filter((q) => q.neq(q.field("status"), "voided"))
              .first();

    const newPrice = latestValidBid ? latestValidBid.amount : lot.startingPrice;
    const newWinnerId = latestValidBid ? latestValidBid.bidderId : null;

    const patchData: { currentPrice: number; winnerId?: string | null } = {
      currentPrice: newPrice,
    };
    if (lot.winnerId !== newWinnerId) {
      patchData.winnerId = newWinnerId;
    }

    await ctx.db.patch("lots", bid.lotId, patchData);
    await reconcileBrowseProjection(ctx, lot._id);

    await logAudit(ctx, {
      action: "VOID_BID",
      targetId: args.bidId,
      targetType: "bid",
      details: `Reason: ${args.reason}. New Price: ${String(newPrice)}${lot.winnerId !== newWinnerId ? `. Winner recalculated to ${String(newWinnerId)}` : ""}`,
    });

    return { success: true };
  },
});

// --- Seller profile ---

/**
 * Set (or clear) how quickly a seller usually replies, shown on their public
 * seller card. Pass `responseTime: null` to clear it, which hides the line.
 * Admin only; writes an audit log entry.
 */
export const setSellerResponseTime = mutation({
  args: {
    userId: v.string(),
    responseTime: v.union(sellerResponseTimeValidator, v.null()),
  },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();
    if (!profile) throw new Error("Profile not found");

    const previous = profile.sellerResponseTime ?? null;
    await ctx.db.patch("profiles", profile._id, {
      sellerResponseTime: args.responseTime ?? undefined,
      updatedAt: Date.now(),
    });

    await logAudit(ctx, {
      action: "SET_SELLER_RESPONSE_TIME",
      targetId: args.userId,
      targetType: "profile",
      details: JSON.stringify({ from: previous, to: args.responseTime }),
    });

    return { success: true };
  },
});

// --- Support / Disputes ---

/**
 * Resolve a support ticket with a resolution comment.
 *
 * Marks the ticket as resolved and records the admin who resolved it.
 * Only accessible to admin users.
 */
export const resolveTicket = mutation({
  args: { ticketId: v.id("supportTickets"), resolution: v.string() },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const authUser = await getAuthUser(ctx);
    if (!authUser) {
      throw new Error("Admin identity not found or invalid");
    }

    const ticket = await ctx.db.get("supportTickets", args.ticketId);
    if (!ticket) {
      throw new Error("Ticket not found");
    }

    if (ticket.status !== "open") {
      return { success: true };
    }

    await ctx.db.patch("supportTickets", args.ticketId, {
      status: "resolved",
      closedAt: Math.max(Date.now(), ticket.updatedAt),
      updatedAt: Math.max(Date.now(), ticket.updatedAt),
      resolvedBy: authUser.userId ?? authUser._id,
    });

    await updateCounter(ctx, "support", "open", -1);
    await updateCounter(ctx, "support", "resolved", 1);

    await logAudit(ctx, {
      action: "RESOLVE_TICKET",
      targetId: args.ticketId,
      targetType: "supportTicket",
      details: JSON.stringify({ resolution: args.resolution }),
    });

    return { success: true };
  },
});

// --- Transport quote requests ---

/**
 * Mark a transport quote request as handled.
 *
 * Records the admin and time, and writes an audit log. Marking an already
 * handled request is a no-op. Only accessible to admin users.
 */
export const markTransportQuoteHandled = mutation({
  args: { requestId: v.id("transportQuoteRequests") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const authUser = await getAuthUser(ctx);
    if (!authUser) {
      throw new Error("Admin identity not found or invalid");
    }

    const request = await ctx.db.get("transportQuoteRequests", args.requestId);
    if (!request) {
      throw new Error("Transport quote request not found");
    }
    if (request.status === "handled") return null;

    await ctx.db.patch("transportQuoteRequests", args.requestId, {
      status: "handled",
      handledBy: authUser.userId ?? authUser._id,
      handledAt: Date.now(),
    });

    await logAudit(ctx, {
      action: "HANDLE_TRANSPORT_QUOTE",
      targetId: args.requestId,
      targetType: "transportQuote",
    });
    return null;
  },
});

// --- Communication / Announcements ---

/**
 * Create a platform-wide announcement.
 *
 * Broadcasts an announcement to all users as a notification.
 * Only accessible to admin users.
 */
export const createAnnouncement = mutation({
  args: { title: v.string(), message: v.string() },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const title = args.title.trim();
    const message = args.message.trim();

    if (title.length === 0 || title.length > 200) {
      throw new Error("Title must be between 1 and 200 characters");
    }
    if (message.length === 0 || message.length > 2000) {
      throw new Error("Message must be between 1 and 2000 characters");
    }

    await ctx.db.insert("notifications", {
      recipientId: "all",
      type: "info",
      title,
      message,
      isRead: false,
      createdAt: Date.now(),
      kind: "announcement",
      category: "account",
    });

    await updateCounter(ctx, "announcements", "total", 1);

    await logAudit(ctx, {
      action: "CREATE_ANNOUNCEMENT",
      targetId: "all",
      targetType: "announcement",
      details: title,
    });

    return { success: true };
  },
});

// --- Maintenance ---

/**
 * Maintenance mutation to synchronize winnerId with the highest bidder of each
 * lot's latest sale.
 *
 * Processes lots in batches to avoid runtime/memory limits.
 * Returns a cursor if more lots need processing.
 *
 * Only accessible to admin users.
 */
export const syncLotWinners = mutation({
  args: {
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
  },
  returns: v.object({
    processed: v.number(),
    updated: v.number(),
    continueCursor: v.union(v.string(), v.null()),
    isDone: v.boolean(),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const batchSize = Math.max(
      1,
      Math.min(Math.floor(args.batchSize ?? 50) || 50, 100)
    );

    const lotsQuery = ctx.db.query("lots");

    const results = await lotsQuery.paginate({
      numItems: batchSize,
      cursor: args.cursor ?? null,
    });

    let updatedCount = 0;

    for (const lot of results.page) {
      // A sold lot with a payment record keeps the winner it was sold to.
      if (lot.status === "sold" && (await getLotPaymentByLot(ctx, lot._id))) {
        continue;
      }
      const leader = await currentSaleLeadingBid(ctx, lot);
      const currentWinnerId = leader?.bidderId ?? null;

      if ((lot.winnerId ?? null) !== currentWinnerId) {
        await ctx.db.patch("lots", lot._id, {
          winnerId: currentWinnerId,
        });
        updatedCount++;
      }
    }

    if (updatedCount > 0) {
      await logAudit(ctx, {
        action: "SYNC_AUCTION_WINNERS_BATCH",
        targetId: "batch",
        targetType: "lot",
        details: `Processed batch of ${String(results.page.length)} lots, updated ${String(updatedCount)} winners.`,
      });
    }

    return {
      processed: results.page.length,
      updated: updatedCount,
      continueCursor: results.continueCursor,
      isDone: results.isDone,
    };
  },
});
