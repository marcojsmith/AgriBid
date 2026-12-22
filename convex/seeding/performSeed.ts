import type { MutationCtx } from "../_generated/server";
import { recalculateCounters } from "../lib/seedCounters";
import { seedEquipmentCatalogue } from "./catalogue";
import { seedMockUsers, seedSellerResponseTimes } from "./mockUsers";
import {
  seedActivityFeeds,
  seedFaqItems,
  seedLegalPages,
  seedPlatformFees,
  seedProfileFlag,
  seedWelcomeNotification,
} from "./records";
import {
  seedDemoFinanceContact,
  seedPlatformSettingDefaults,
  seedPublicSettings,
} from "./settings";

/**
 * Populates the database with the full showcase dataset: categories, equipment
 * metadata, mock users, auction events, lots, and every related record (bids,
 * proxy bids, reviews, lot fees, watchlist, conversations, notifications,
 * support tickets, user activity and moderation flags), followed by FAQ and
 * counters.
 *
 * Idempotent: rows with a natural unique key (categories, metadata, profiles,
 * lots, bids, reviews, watchlist, conversations, proxy bids, lot fees)
 * are only inserted when absent. Records without one (notifications, support
 * tickets, user activity, flags) are only seeded while their table is empty.
 * Auction event containers are looked up by a manual `seedId` scan (the
 * `auctions` table has no `by_seedId` index; this only runs during seeding,
 * over a handful of rows, so a `.collect()` + `.find()` is fine).
 *
 * @param ctx - Mutation context.
 * @param options - Seed options.
 * @param options.demoFinanceContact - Seed the DEMO finance contact settings.
 * True only for the explicit demo seed (`runSeed`); `weeklyReset` passes false
 * because it also runs on the production showcase, where nothing may be
 * invented about the company or its contacts.
 * @param options.recalculate - Recompute the dashboard counters from the whole
 * tables (default true). `weeklyReset` passes false: it deletes nothing, so
 * the counters stay correct, and the tables only grow, so a full read in one
 * mutation would eventually exceed Convex's read limits.
 */
export async function performSeed(
  ctx: MutationCtx,
  options: { demoFinanceContact: boolean; recalculate?: boolean }
): Promise<void> {
  const now = Date.now();

  await seedPublicSettings(ctx, now);
  await seedPlatformSettingDefaults(ctx, now);
  if (options.demoFinanceContact) {
    await seedDemoFinanceContact(ctx, now);
  }

  // 0-1. Categories and equipment metadata
  await seedEquipmentCatalogue(ctx, now);

  // 2-2.75. Mock seller, admin and synthetic users
  const sellerId = await seedMockUsers(ctx, now);

  await seedPlatformFees(ctx, now);
  await seedSellerResponseTimes(ctx, sellerId);
  await seedWelcomeNotification(ctx, now);
  await seedActivityFeeds(ctx, now, sellerId);
  await seedProfileFlag(ctx, now);
  await seedFaqItems(ctx);
  await seedLegalPages(ctx);

  // 5. Update Metrics (Counters)
  if (options.recalculate !== false) {
    await recalculateCounters(ctx);
  }

  console.log("Seeding and metric calculation completed successfully.");
}
