import { ConvexError, v } from "convex/values";

import { internalMutation, type MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { lotCloseTime } from "./lib/lotClose";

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
  const [lot, existing] = await Promise.all([
    ctx.db.get("lots", lotId),
    ctx.db
      .query("browseProjection")
      .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
      .unique(),
  ]);
  const sale = lot?.auctionId
    ? await ctx.db.get("auctions", lot.auctionId)
    : null;
  if (
    lot?.status !== "assigned" ||
    lot.hiddenByFlags === true ||
    sale?.status !== "published"
  ) {
    if (!existing) return false;
    await ctx.db.delete("browseProjection", existing._id);
    return true;
  }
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
      return false;
    await ctx.db.patch("browseProjection", existing._id, projection);
  } else {
    await ctx.db.insert("browseProjection", projection);
  }
  return true;
}

/** Reconciles one lot after a source change. Not a public endpoint. */
export const reconcileLot = internalMutation({
  args: { lotId: v.id("lots") },
  returns: v.boolean(),
  handler: async (ctx, { lotId }) => reconcileBrowseProjection(ctx, lotId),
});

/**
 * Reconciles one bounded page. Scan lots first, then projection rows to remove
 * orphans. Repeating both phases repairs changes made during an earlier pass;
 * no completion marker is written and public reads do not use this table.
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
    for (const row of page.page) {
      const lotId = "lotId" in row ? row.lotId : row._id;
      if (await reconcileBrowseProjection(ctx, lotId)) updated++;
    }
    return {
      processed: page.page.length,
      updated,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
