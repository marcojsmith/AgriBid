import { ConvexError, v } from "convex/values";

import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { lotCloseTime } from "./lib/lotClose";

// Bulk status updates reconcile up to 50 lots in one transaction.
const MAX_LIVE_PROJECTIONS = 2;
const DUPLICATE_REPAIR_BATCH = 32;

/**
 * Rebuilds one dormant projection from the current authoritative documents.
 * The caller must run this in the same transaction as the source read/write.
 *
 * @param ctx - Mutation context
 * @param lotId - Lot to reconcile, including a deleted lot
 * @returns Whether the projection changed
 */
export async function reconcileBrowseProjection(
  ctx: MutationCtx,
  lotId: Id<"lots">
): Promise<boolean> {
  return (await reconcileProjectionResult(ctx, lotId)) === "updated";
}

async function reconcileProjectionResult(
  ctx: MutationCtx,
  lotId: Id<"lots">
): Promise<"updated" | "unchanged" | "overflow"> {
  const [lot, rows] = await Promise.all([
    ctx.db.get("lots", lotId),
    ctx.db
      .query("browseProjection")
      .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
      .take(MAX_LIVE_PROJECTIONS + 1),
  ]);
  if (rows.length > MAX_LIVE_PROJECTIONS) {
    // This table is dormant. Preserve the authoritative transaction and leave
    // these rows for the bounded operator repair before any read cutover.
    return "overflow";
  }
  const [existing, ...duplicates] = rows;
  const sale = lot?.auctionId
    ? await ctx.db.get("auctions", lot.auctionId)
    : null;
  if (
    lot?.status !== "assigned" ||
    lot.hiddenByFlags === true ||
    sale?.status !== "published"
  ) {
    for (const row of rows) await ctx.db.delete("browseProjection", row._id);
    return rows.length > 0 ? "updated" : "unchanged";
  }
  for (const row of duplicates)
    await ctx.db.delete("browseProjection", row._id);
  const projection = {
    lotId,
    saleId: sale._id,
    startsAt: sale.startTime,
    closesAt: lotCloseTime(lot, sale),
  };
  if (existing) {
    if (
      existing.saleId === projection.saleId &&
      existing.startsAt === projection.startsAt &&
      existing.closesAt === projection.closesAt
    )
      return duplicates.length > 0 ? "updated" : "unchanged";
    await ctx.db.patch("browseProjection", existing._id, projection);
  } else {
    await ctx.db.insert("browseProjection", projection);
  }
  return "updated";
}

/** Removes at most 32 duplicate rows for one lot; repeat until hasMore is false. */
export const repairDuplicates = internalMutation({
  args: { lotId: v.id("lots") },
  returns: v.object({ deleted: v.number(), hasMore: v.boolean() }),
  handler: async (ctx, { lotId }) => {
    const rows = await ctx.db
      .query("browseProjection")
      .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
      .take(DUPLICATE_REPAIR_BATCH + 2);
    const extra = rows.slice(1, DUPLICATE_REPAIR_BATCH + 1);
    for (const row of extra) await ctx.db.delete("browseProjection", row._id);
    const hasMore = rows.length > DUPLICATE_REPAIR_BATCH + 1;
    if (!hasMore) await reconcileBrowseProjection(ctx, lotId);
    return { deleted: extra.length, hasMore };
  },
});

/** Scans one bounded projection page for lots with duplicate rows. */
export const findDuplicates = internalQuery({
  args: {
    cursor: v.union(v.string(), v.null()),
    pageSize: v.optional(v.number()),
  },
  returns: v.object({
    lotIds: v.array(v.id("lots")),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, { cursor, pageSize = 100 }) => {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      throw new ConvexError(
        "Projection page size must be an integer from 1 to 100."
      );
    }
    const page = await ctx.db
      .query("browseProjection")
      .paginate({ cursor, numItems: pageSize });
    const seen = new Set<Id<"lots">>();
    const duplicates = new Set<Id<"lots">>();
    for (const row of page.page) {
      if (seen.has(row.lotId)) continue;
      seen.add(row.lotId);
      const rows = await ctx.db
        .query("browseProjection")
        .withIndex("by_lotId", (q) => q.eq("lotId", row.lotId))
        .take(2);
      if (rows.length > 1) duplicates.add(row.lotId);
    }
    return {
      lotIds: [...duplicates],
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** Reconciles one lot; false means unchanged or duplicate overflow. Internal only. */
export const reconcileLot = internalMutation({
  args: { lotId: v.id("lots") },
  returns: v.boolean(),
  handler: async (ctx, { lotId }) => reconcileBrowseProjection(ctx, lotId),
});

/**
 * Reconciles one bounded page. Scan lots first, then projection rows to remove
 * orphans. Repeating both phases repairs changes made during an earlier pass;
 * overflow counts skipped page rows (not distinct lots); no completion marker
 * is written and public reads do not use this table.
 */
export const reconcilePage = internalMutation({
  args: {
    phase: v.union(v.literal("lots"), v.literal("projection")),
    cursor: v.union(v.string(), v.null()),
    pageSize: v.optional(v.number()),
  },
  returns: v.object({
    processed: v.number(),
    updated: v.number(),
    overflow: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, { phase, cursor, pageSize = 100 }) => {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      throw new ConvexError(
        "Projection page size must be an integer from 1 to 100."
      );
    }
    const page =
      phase === "lots"
        ? await ctx.db.query("lots").paginate({ cursor, numItems: pageSize })
        : await ctx.db
            .query("browseProjection")
            .paginate({ cursor, numItems: pageSize });
    let updated = 0;
    let overflow = 0;
    for (const row of page.page) {
      const lotId = "lotId" in row ? row.lotId : row._id;
      const result = await reconcileProjectionResult(ctx, lotId);
      if (result === "updated") updated++;
      if (result === "overflow") overflow++;
    }
    return {
      processed: page.page.length,
      updated,
      overflow,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
