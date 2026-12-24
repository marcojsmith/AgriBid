import { v } from "convex/values";

import { internalMutation } from "../_generated/server";
import { formatNotificationRand, notify } from "../lib/notify";
import {
  recordSettlementFailure,
  sweepSettlementFailures,
} from "../lib/settlementFailures";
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
 * Internal mutation: record the lots that failed to settle and remove rows that
 * are out of date. Nested by its callers, so a throw loses only the record.
 */
export const syncSettlementFailures = internalMutation({
  args: {
    failures: v.array(v.object({ lotId: v.id("lots"), error: v.string() })),
    now: v.number(),
    // True for an admin's retry: rewrite even a recently written row.
    force: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { failures, now, force }) => {
    for (const { lotId, error } of failures) {
      const lot = await ctx.db.get("lots", lotId);
      if (lot?.status === "assigned") {
        await recordSettlementFailure(ctx, lot, error, now, force);
      }
    }
    await sweepSettlementFailures(ctx, now);
    return null;
  },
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
