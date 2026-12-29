// app/convex/seed.ts
import { v } from "convex/values";

import { internalMutation, mutation } from "./_generated/server";
import { getCallerRole } from "./lib/auth";
import { releaseAllDepositCredits } from "./lib/lotPayments";
import { getCounter, logAudit, updateCounter } from "./admin_utils";
import { scheduleRetime } from "./wbtDemo";
import {
  checkDestructiveAccess,
  type DestructiveAccessPath,
} from "./seeding/access";
import {
  clearAuctionsTableWithStorage,
  clearLotScopedCounters,
  clearLotsTableWithStorage,
  clearProfilesTableWithStorage,
  clearTable,
  resetLotFeeCounters,
  type SeedTableNames,
} from "./seeding/clearTables";
import { ensureMockSellerProfile } from "./seeding/mockUsers";
import { performSeed } from "./seeding/performSeed";

export type { DestructiveAccessPath };

/**
 * Shared seeding logic for both local development and Vercel Previews.
 * This is idempotent: it checks for existing records before inserting.
 *
 * SECURITY: This mutation is protected by admin authentication, a valid
 * SEED_SECRET, or local development with ALLOW_DEV_SEED=true opt-in.
 */
export const runSeed = mutation({
  args: {
    providedSeed: v.optional(v.string()),
    clear: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const seedSecret = process.env.SEED_SECRET;
    const isSecretMatch = !!seedSecret && args.providedSeed === seedSecret;

    let accessPath: DestructiveAccessPath;

    if (isSecretMatch) {
      accessPath = "secret";
    } else {
      accessPath = await checkDestructiveAccess(ctx);
    }

    console.warn(
      `[seed] Destructive operation invoked via ${accessPath} access path`
    );

    if (accessPath === "admin") {
      const role = await getCallerRole(ctx);
      if (role === "admin") {
        await logAudit(ctx, {
          action: "run_seed",
          targetType: "database",
          details: JSON.stringify({ clear: args.clear ?? false }),
        });
      }
    }

    if (args.clear) {
      const tablesToClear: SeedTableNames[] = [
        "bids",
        "lotBidders",
        "proxy_bids",
        "watchlist",
        "reviews",
        "conversations",
        "messages",
        "notifications",
        "supportTickets",
        "supportTicketMessages",
        "userActivity",
        "lotFlags",
        "profileFlags",
        "lotFees",
        "lotPayments",
        "invoiceWaiting",
        "settlementFailures",
        "counters",
        "lotViewers",
        "engagementScores",
        "equipmentMetadata",
        "equipmentCategories",
      ];

      const auctionsCount = await clearAuctionsTableWithStorage(ctx);
      const lotsCount = await clearLotsTableWithStorage(ctx);
      console.log(
        `Cleared ${auctionsCount.toString()} records from auctions with storage.`
      );
      console.log(
        `Cleared ${lotsCount.toString()} records from lots with storage.`
      );

      for (const tableName of tablesToClear) {
        const deletedCount = await clearTable(ctx, tableName);
        console.log(
          `Cleared ${deletedCount.toString()} records from ${tableName}.`
        );
      }
    }

    await performSeed(ctx, { demoFinanceContact: true });
    await scheduleRetime(ctx, Date.now());

    return null;
  },
});

export const clearAuctions = mutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const accessPath = await checkDestructiveAccess(ctx);

    console.warn(`[seed] clearAuctions invoked via ${accessPath} access path`);

    if (accessPath === "admin") {
      const role = await getCallerRole(ctx);
      if (role === "admin") {
        await logAudit(ctx, {
          action: "clear_auctions",
          targetType: "database",
        });
      }
    }

    const totalBidsDeleted = await clearTable(ctx, "bids");
    await clearTable(ctx, "lotBidders");
    const lotsCount = await clearLotsTableWithStorage(ctx);
    // Watch rows and per-lot / per-sale counters belong to the lots just deleted.
    await clearTable(ctx, "watchlist");
    await clearTable(ctx, "lotViewers");
    await clearTable(ctx, "engagementScores");
    await clearLotScopedCounters(ctx);
    const auctionsCount = await clearAuctionsTableWithStorage(ctx);
    const lotFeesCount = await clearTable(ctx, "lotFees");
    // Payments belong to the lots just deleted; free the deposits they used.
    await releaseAllDepositCredits(ctx);
    await clearTable(ctx, "lotPayments");
    await clearTable(ctx, "invoiceWaiting");
    await clearTable(ctx, "settlementFailures");

    await resetLotFeeCounters(ctx);

    console.log(
      `Cleared ${auctionsCount.toString()} auction events, ${lotsCount.toString()} lots, ${totalBidsDeleted.toString()} bids and ${lotFeesCount.toString()} lot fees.`
    );
    return auctionsCount + lotsCount;
  },
});

/**
 * Wipe all user and application data.
 * USE WITH CAUTION.
 */
export const clearAllData = mutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const accessPath = await checkDestructiveAccess(ctx);

    console.warn(`[seed] clearAllData invoked via ${accessPath} access path`);

    if (accessPath === "admin") {
      const role = await getCallerRole(ctx);
      if (role === "admin") {
        await logAudit(ctx, {
          action: "clear_all_data",
          targetType: "database",
        });
      }
    }

    const appTables: SeedTableNames[] = [
      "bids",
      "lotBidders",
      "watchlist",
      "counters",
      "lotViewers",
      "engagementScores",
      "equipmentMetadata",
      "lotFees",
      "lotPayments",
      "invoiceWaiting",
      "settlementFailures",
    ];

    let totalDeleted = 0;

    totalDeleted += await clearAuctionsTableWithStorage(ctx);
    totalDeleted += await clearLotsTableWithStorage(ctx);
    await releaseAllDepositCredits(ctx);

    const ticketSequence = await getCounter(ctx, "supportTicketSequence");
    for (const tableName of appTables) {
      totalDeleted += await clearTable(ctx, tableName);
    }
    if (ticketSequence) {
      await updateCounter(
        ctx,
        "supportTicketSequence",
        "total",
        ticketSequence.total ?? 0,
        true
      );
    }

    totalDeleted += await clearProfilesTableWithStorage(ctx);

    await resetLotFeeCounters(ctx);

    return totalDeleted;
  },
});

/**
 * Weekly showcase reset: keeps the demo deployment fresh WITHOUT deleting
 * anything. It
 *
 * 1. re-applies the static reference seed (settings defaults, categories,
 *    equipment metadata, mock users, FAQ, legal drafts; all insert-if-absent,
 *    never overwriting an admin-set value),
 * 2. re-times every imported webuytractors.shop sale relative to now (one live
 *    sale, one upcoming, the rest closed in the past), resets bidding on the
 *    live and upcoming sales (only the synthetic `mock-*` bids and watches are
 *    removed) and re-adds a few demo bids so engagement counters stay sane.
 *
 * It never deletes lots, auctions, photos, profiles or real users' data, and
 * never invents company details (the demo finance contact is not seeded).
 * Run `scripts/import-wbt.ts` once to load the catalogue it re-times; with no
 * imported sales this only runs the reference seed.
 *
 * Deliberately does NOT call `checkDestructiveAccess`: this is an internal
 * mutation, unreachable from the public API or client, and the cron scheduler
 * invokes it with no caller identity.
 */
export const weeklyReset = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    console.warn(
      "[seed] weeklyReset invoked via system cron (internal mutation)"
    );

    await logAudit(ctx, {
      action: "weekly_reset",
      targetType: "database",
      system: true,
    });

    await ensureMockSellerProfile(ctx);

    // Production-safe: no demo finance contact (see performSeed).
    await performSeed(ctx, { demoFinanceContact: false, recalculate: false });

    const scheduled = await scheduleRetime(ctx, Date.now());
    console.log(
      `Scheduled a re-time of ${scheduled.toString()} imported sales.`
    );

    return null;
  },
});
