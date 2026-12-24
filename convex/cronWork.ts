/**
 * The work of each mutation cron job as its own mutation, so that the wrapper in
 * `convex/cronJobs.ts` can run it as a sub-transaction and keep the failure
 * record when it throws. Call these only from those wrappers: they skip the
 * on/off switch.
 */
import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import {
  cleanupDraftsHandler,
  expireConsiderationLotsHandler,
  settleExpiredLotsHandler,
} from "./auctions/internal";
import {
  purgeLotViewersHandler,
  refreshEngagementScoresHandler,
} from "./engagement";
import { sendPayByRemindersHandler } from "./lib/payByReminders";
import { sendDueSaleRemindersHandler } from "./push";
import { sendClosingSoonAlertsHandler } from "./watchAlerts";

/** Settles due lots. */
export const settle = internalMutation({
  args: {},
  returns: v.object({
    settled: v.number(),
    failed: v.number(),
    hasMore: v.boolean(),
    firstError: v.optional(v.string()),
  }),
  handler: async (ctx) => await settleExpiredLotsHandler(ctx),
});

/** Expires overdue under-consideration lots. */
export const expireConsideration = internalMutation({
  args: {},
  returns: v.object({ expired: v.number(), hasMore: v.boolean() }),
  handler: async (ctx) => await expireConsiderationLotsHandler(ctx),
});

/** Deletes abandoned drafts. */
export const cleanupDrafts = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number(), errors: v.number() }),
  handler: async (ctx) => await cleanupDraftsHandler(ctx),
});

/** Purges stale lot-viewer rows. */
export const purgeViewers = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number(), hasMore: v.boolean() }),
  handler: async (ctx) => await purgeLotViewersHandler(ctx),
});

/** Recomputes engagement scores. */
export const refreshScores = internalMutation({
  args: {},
  returns: v.object({
    auctions: v.number(),
    upserted: v.number(),
    removed: v.number(),
  }),
  handler: async (ctx) => await refreshEngagementScoresHandler(ctx),
});

/** Sends due sale-open reminders. */
export const saleReminders = internalMutation({
  args: {},
  returns: v.object({ sent: v.number(), hasMore: v.boolean() }),
  handler: async (ctx) => await sendDueSaleRemindersHandler(ctx, Date.now()),
});

/** Sends due closing-soon alerts. */
export const closingSoonAlerts = internalMutation({
  args: {},
  returns: v.object({ notified: v.number(), hasMore: v.boolean() }),
  handler: async (ctx) => await sendClosingSoonAlertsHandler(ctx, Date.now()),
});

/** Sends due pay-by reminders. */
export const paymentReminders = internalMutation({
  args: {},
  returns: v.object({ sent: v.number(), hasMore: v.boolean() }),
  handler: async (ctx) => await sendPayByRemindersHandler(ctx, Date.now()),
});

/**
 * Marks sales that have just opened. Nothing else writes when a sale starts, so
 * a lot list Convex cached beforehand would go on leaving its lots out.
 */
export const saleOpenings = internalMutation({
  args: {},
  returns: v.object({ marked: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const started = await ctx.db
      .query("auctions")
      .withIndex("by_status_startTime", (q) =>
        q.eq("status", "published").lte("startTime", now)
      )
      .collect();
    // Saved since it started: already marked, or changed, which did the same.
    const opened = started.filter((sale) => sale.updatedAt < sale.startTime);
    await Promise.all(
      opened.map((sale) =>
        ctx.db.patch("auctions", sale._id, { updatedAt: now })
      )
    );
    return { marked: opened.length };
  },
});
