import type { MutationCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { deleteAuctionImages, safeDelete } from "../lib/storage";
import { deleteLotVersionFiles } from "../lib/uploads";
import { clearTotals } from "../lib/adminTotals";

/**
 * Tables the seed operations are allowed to clear.
 */
export type SeedTableNames =
  | "auctions"
  | "lots"
  | "bids"
  | "lotBidders"
  | "profiles"
  | "watchlist"
  | "equipmentMetadata"
  | "equipmentCategories"
  | "counters"
  | "lotViewers"
  | "engagementScores"
  | "proxy_bids"
  | "reviews"
  | "conversations"
  | "messages"
  | "notifications"
  | "supportTickets"
  | "supportTicketMessages"
  | "userActivity"
  | "lotFlags"
  | "profileFlags"
  | "lotFees"
  | "lotPayments"
  // Only the waiting list: issued invoices and their numbers are never cleared.
  | "invoiceWaiting"
  | "settlementFailures";

const BATCH_SIZE = 500;

/**
 * Deletes the `lotNumber:*`, `lots:*` (per-sale visible lot counts), `watchers:*`, `bids:*`, `views:*` and
 * `anonviews:*` counters, which are scoped to lots and auctions that no longer
 * exist after a lots/auctions clear.
 *
 * @param ctx - Mutation context.
 */
export async function clearLotScopedCounters(ctx: MutationCtx): Promise<void> {
  for (const [from, to] of [
    ["lotNumber:", "lotNumber;"],
    ["lots:", "lots;"],
    ["watchers:", "watchers;"],
    ["bids:", "bids;"],
    ["views:", "views;"],
    ["anonviews:", "anonviews;"],
  ] as const) {
    let batch = await ctx.db
      .query("counters")
      .withIndex("by_name", (q) => q.gte("name", from).lt("name", to))
      .take(BATCH_SIZE);
    while (batch.length > 0) {
      await Promise.all(batch.map((c) => ctx.db.delete("counters", c._id)));
      batch = await ctx.db
        .query("counters")
        .withIndex("by_name", (q) => q.gte("name", from).lt("name", to))
        .take(BATCH_SIZE);
    }
  }
}

/**
 * Resets the lotFees counter to zero after clearing the table.
 * Ensures consistency between cleared lotFees rows and aggregate counters.
 *
 * @param ctx - Mutation context.
 */
export async function resetLotFeeCounters(ctx: MutationCtx): Promise<void> {
  const counter = await ctx.db
    .query("counters")
    .withIndex("by_name", (q) => q.eq("name", "lotFees"))
    .unique();

  if (counter) {
    await ctx.db.patch("counters", counter._id, {
      buyerTotal: 0,
      sellerTotal: 0,
      updatedAt: Date.now(),
    });
  }
}

/**
 * Batch-deletes every row from a table using the shared batched pattern.
 *
 * @param ctx - Mutation context used for the queries and deletes.
 * @param tableName - Table to clear.
 * @returns The number of rows deleted.
 */
export async function clearTable(
  ctx: MutationCtx,
  tableName: SeedTableNames
): Promise<number> {
  let deletedCount = 0;
  let batch = await ctx.db.query(tableName).take(BATCH_SIZE);
  while (batch.length > 0) {
    await Promise.all(batch.map((item) => ctx.db.delete(tableName, item._id)));
    deletedCount += batch.length;
    batch = await ctx.db.query(tableName).take(BATCH_SIZE);
  }
  if (tableName === "lotFees") await clearTotals(ctx, "lotFees");
  return deletedCount;
}

/**
 * Deletes a profile's KYC document blobs from storage, then deletes the
 * profile row itself.
 *
 * @param ctx - Mutation context used for the storage and row deletes.
 * @param profile - The profile to delete.
 */
async function deleteProfileWithKYCStorage(
  ctx: MutationCtx,
  profile: Doc<"profiles">
): Promise<void> {
  for (const documentId of profile.kycDocuments ?? []) {
    await safeDelete(ctx, documentId, "kyc document");
  }
  const registrationDocs = await ctx.db
    .query("registrationDocuments")
    .withIndex("by_userId_and_kind", (q) => q.eq("userId", profile.userId))
    .take(10);
  for (const doc of registrationDocs) {
    await safeDelete(ctx, doc.storageId, "registration document");
    await ctx.db.delete("registrationDocuments", doc._id);
  }
  const deposit = await ctx.db
    .query("registrationDeposits")
    .withIndex("by_userId", (q) => q.eq("userId", profile.userId))
    .unique();
  if (deposit) await ctx.db.delete("registrationDeposits", deposit._id);
  await ctx.db.delete("profiles", profile._id);
}

/**
 * Batch-deletes every lot, removing the storage blobs it references
 * (images and condition report) first so no orphaned files are left behind.
 *
 * @param ctx - Mutation context used for the queries and deletes.
 * @returns The number of lots deleted.
 */
export async function clearLotsTableWithStorage(
  ctx: MutationCtx
): Promise<number> {
  let deletedCount = 0;
  let batch = await ctx.db.query("lots").take(BATCH_SIZE);
  while (batch.length > 0) {
    await Promise.all(
      batch.map(async (lot) => {
        await deleteLotVersionFiles(
          ctx,
          lot,
          Object.values(lot.photoSizes ?? {})
        );
        await deleteAuctionImages(ctx, lot.images);
        if (lot.conditionReportUrl) {
          await safeDelete(ctx, lot.conditionReportUrl, "condition report");
        }
        if (lot.coldStartVideo) {
          await safeDelete(ctx, lot.coldStartVideo, "cold start video");
        }
        await ctx.db.delete("lots", lot._id);
      })
    );
    deletedCount += batch.length;
    batch = await ctx.db.query("lots").take(BATCH_SIZE);
  }
  return deletedCount;
}

/**
 * Batch-deletes every auction container, removing its referenced banner-image
 * blob first so no orphaned files are left behind.
 *
 * @param ctx - Mutation context used for the queries and deletes.
 * @returns The number of auctions deleted.
 */
export async function clearAuctionsTableWithStorage(
  ctx: MutationCtx
): Promise<number> {
  let deletedCount = 0;
  let batch = await ctx.db.query("auctions").take(BATCH_SIZE);
  while (batch.length > 0) {
    await Promise.all(
      batch.map(async (auction) => {
        if (auction.bannerImage) {
          await safeDelete(ctx, auction.bannerImage, "auction banner image");
        }
        await ctx.db.delete("auctions", auction._id);
      })
    );
    deletedCount += batch.length;
    batch = await ctx.db.query("auctions").take(BATCH_SIZE);
  }
  return deletedCount;
}

/**
 * Batch-deletes every profile, removing referenced KYC document blobs first
 * so no orphaned files are left behind. Admin profiles are NOT preserved —
 * use {@link deleteNonAdminProfiles} when they must be.
 *
 * @param ctx - Mutation context used for the queries and deletes.
 * @returns The number of profiles deleted.
 */
export async function clearProfilesTableWithStorage(
  ctx: MutationCtx
): Promise<number> {
  let deletedCount = 0;
  let batch = await ctx.db.query("profiles").take(BATCH_SIZE);
  while (batch.length > 0) {
    await Promise.all(
      batch.map(async (profile) => deleteProfileWithKYCStorage(ctx, profile))
    );
    deletedCount += batch.length;
    batch = await ctx.db.query("profiles").take(BATCH_SIZE);
  }
  return deletedCount;
}
