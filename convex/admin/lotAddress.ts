/**
 * Admin: read a lot's private collection address (lot review, collection
 * disputes). A mutation, not a query, so every read is written to the audit
 * log, the same pattern as `users.getProfileForKYC`.
 */

import { ConvexError, v } from "convex/values";

import { mutation } from "../_generated/server";
import { logAudit } from "../admin_utils";
import { requireAdmin } from "../lib/auth";
import {
  collectionAddressValidator,
  resolveCollectionAddress,
} from "../lib/lotAddress";

/**
 * Admin only: the lot's collection address (its own, else the seller's
 * Account address for older lots), or null when there is none or it cannot
 * be read. Audited as `VIEW_LOT_COLLECTION_ADDRESS`.
 */
export const getLotCollectionAddress = mutation({
  args: { lotId: v.id("lots") },
  returns: v.union(
    v.null(),
    v.object({
      /** Structured address; null for the free-text Account address. */
      address: v.union(collectionAddressValidator, v.null()),
      formatted: v.string(),
      source: v.union(v.literal("lot"), v.literal("account")),
    })
  ),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const lot = await ctx.db.get("lots", args.lotId);
    if (!lot) throw new ConvexError("Lot not found");
    const seller = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", lot.sellerId))
      .unique();
    const resolved = await resolveCollectionAddress(
      lot,
      seller?.collectionAddress
    );
    await logAudit(ctx, {
      action: "VIEW_LOT_COLLECTION_ADDRESS",
      targetId: args.lotId,
      targetType: "lot",
      details: JSON.stringify({ source: resolved?.source ?? null }),
    });
    return resolved;
  },
});
