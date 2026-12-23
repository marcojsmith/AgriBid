import { v } from "convex/values";

import { internalMutation } from "../_generated/server";
import { formatNotificationRand, notify } from "../lib/notify";
import { expireConsiderationLotsHandler } from "./settlement/consideration";
import { cleanupDraftsHandler } from "./settlement/draftCleanup";
import {
  notifyLotLostArgs,
  notifyLotLostHandler,
  notifyLotOutcomeArgs,
  notifyLotOutcomeHandler,
  pushLotOutcomeArgs,
  pushLotOutcomeHandler,
} from "./settlement/outcomeNotices";
import {
  settleDueLotHandler,
  settleExpiredLotsHandler,
} from "./settlement/settle";

export { formatNotificationRand, notify };
export { cleanupDraftsHandler, expireConsiderationLotsHandler };
export { settleDueLotHandler, settleExpiredLotsHandler };
export {
  enterConsideration,
  resolveConsideration,
  type ConsiderationActor,
  type ConsiderationOutcome,
} from "./settlement/consideration";
export {
  AUCTION_BUYER_FEE_NAME,
  AUCTION_SELLER_FEE_NAME,
  PLATFORM_BUYER_FEE_NAME,
  calculateAndRecordFees,
  computeResolvedDefaultFees,
  type ResolvedDefaultFee,
} from "./settlement/fees";
export {
  logAuctionSettlementActivity,
  notifySale,
  scheduleLotOutcome,
} from "./settlement/outcomeNotices";
export {
  findWinningBid,
  isReserveMet,
  rankForSettlement,
  saleBidScope,
  tryRankForSettlement,
  type SaleBidScope,
  type SettlementRanking,
} from "./settlement/ranking";
export { findDueLots, settleLot } from "./settlement/settle";

/** Continues sold-lot jobs already queued when the paging worker is deployed. */
export const notifyLotLost = internalMutation({
  args: notifyLotLostArgs,
  returns: v.null(),
  handler: notifyLotLostHandler,
});

/** Writes one page of final notices and schedules the next cursor. */
export const notifyLotOutcome = internalMutation({
  args: notifyLotOutcomeArgs,
  returns: v.null(),
  handler: notifyLotOutcomeHandler,
});

/** Prepares push for a committed watcher page without affecting inbox delivery. */
export const pushLotOutcome = internalMutation({
  args: pushLotOutcomeArgs,
  returns: v.null(),
  handler: pushLotOutcomeHandler,
});

/** Internal mutation: expire overdue under-consideration lots to unsold. */
export const expireConsiderationLots = internalMutation({
  args: {},
  returns: v.object({ expired: v.number(), hasMore: v.boolean() }),
  handler: expireConsiderationLotsHandler,
});

/**
 * Internal mutation: settle one due lot. The settlement run nests it, so a lot
 * that throws rolls back alone.
 */
export const settleDueLot = internalMutation({
  args: { lotId: v.id("lots"), now: v.number() },
  returns: v.boolean(),
  handler: settleDueLotHandler,
});

/**
 * Internal mutation to settle auctions that have reached their end time.
 */
export const settleExpiredLots = internalMutation({
  args: {},
  returns: v.object({
    settled: v.number(),
    failed: v.number(),
    hasMore: v.boolean(),
    firstError: v.optional(v.string()),
  }),
  handler: async (ctx) => await settleExpiredLotsHandler(ctx, { manual: true }),
});

/**
 * Internal mutation to clean up old draft lots.
 * Deletes drafts older than 30 days and their associated storage.
 */
export const cleanupDrafts = internalMutation({
  args: {},
  returns: v.object({
    deleted: v.number(),
    errors: v.number(),
  }),
  handler: cleanupDraftsHandler,
});
