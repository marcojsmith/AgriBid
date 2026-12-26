import { v, ConvexError } from "convex/values";

import { mutation } from "../../_generated/server";
import { hasCurrentSaleBid } from "../../lib/saleLeader";
import { notify, saleScope } from "../../lib/notify";
import {
  getBuyerPremiumPct,
  getMinPhotosPerLot,
} from "../../admin/platformSettings";
import { MAX_SALE_LOTS } from "../../constants";
import { requireAdmin } from "../../lib/auth";
import { publicCatalogueSaleTitle } from "../../lib/catalogueSaleCopy";
import { lotCloseTime } from "../../lib/lotClose";
import { assertRatePrecision } from "../../lib/ratePrecision";
import { scheduleSavedSearchAlerts } from "../../lib/savedSearchSchedule";
import { percentToFraction } from "../../lib/buyerPremium";
import {
  issueNextLotNumber,
  resetBidCount,
  lotNumberCounterName,
  syncAuctionLotCount,
} from "../../lib/lotCounters";
import { adjustLotStatusCounters } from "../../lots/mutations/helpers";
import { clearObsoleteUnstampedProxies } from "../proxy_bidding";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { getCounter, logAudit, updateCounter } from "../../admin_utils";
import { checkSaleLot, numberDraftLots, readSaleLots } from "../saleBuilder";
import { reconcileBrowseProjection } from "../../browseProjection";

async function preserveIssuedNumber(
  ctx: MutationCtx,
  auctionId: Id<"auctions">,
  lotNumber: number
) {
  const name = lotNumberCounterName(auctionId);
  const counter = await getCounter(ctx, name);
  if (lotNumber > (counter?.total ?? 0))
    await updateCounter(ctx, name, "total", lotNumber, true);
}

/**
 * Tells a seller their approved lot is now in a published sale. Sent once per
 * lot (the event key), at publish or when an admin adds the lot to a published
 * sale, never at approval.
 *
 * @param ctx - The mutation context.
 * @param lot - The lot that is now visible in the sale.
 * @param auction - The sale it is in.
 */
export async function notifyLotApprovedInSale(
  ctx: MutationCtx,
  lot: Pick<Doc<"lots">, "_id" | "sellerId" | "title"> & { lotNumber?: number },
  auction: Pick<Doc<"auctions">, "_id" | "seedId" | "title">
): Promise<void> {
  await notify(ctx, {
    recipientId: lot.sellerId,
    kind: "lotApprovedInSale",
    target: { type: "lot", lotId: lot._id },
    snapshot: {
      lotTitle: lot.title,
      lotNumber: lot.lotNumber,
      saleName: publicCatalogueSaleTitle(auction),
    },
    eventKey: `in-sale:${lot._id}:${saleScope(auction._id)}`,
  });
}

/**
 * Admin assigns an approved lot to an auction container.
 * The target auction does not need to be published yet: admins may pre-stage
 * lots into a `draft` auction before publishing it.
 *
 * Snapshots, so later edits cannot retroactively change this lot:
 * - the auction's fee defaults (`defaultBuyerPremiumPct`/
 *   `defaultSellerCommissionPct`) onto `resolvedBuyerPremiumPct`/
 *   `resolvedSellerCommissionPct` (issue #318). The buyer premium is always
 *   snapshotted: from the auction with `premiumSource: "auction"`, otherwise
 *   the platform default (percent -> fraction, 4 dp) with `premiumSource:
 *   "platform"`. Settlement decides which premium actually applies (see
 *   `resolveBuyerPremium`), so the buyer is never charged twice. The seller
 *   commission is snapshotted only when the auction sets one, with
 *   `commissionSource: "auction"`; it then replaces active seller % fee rows
 *   (see `resolveSellerCommission`).
 * - the seller's VAT status and type from their profile (unset stays
 *   undefined). Neither changes any amount (ADR 0017); the type drives the
 *   public "Dealer" / "Private seller" label.
 *
 * A lot from an earlier sale starts afresh: its price goes back to the starting
 * price, with no leader and a bid count of 0 (ADR 0060).
 *
 * @param ctx - Mutation context.
 * @param args - The lot and target auction ids.
 * @param args.lotId - The approved lot to assign.
 * @param args.auctionId - The auction container to assign it to.
 * @param mode - Draft assignment or deliberate addition to a published sale.
 * @returns `{ success: true }` once assigned.
 */
export const assignLotToAuctionHandler = async (
  ctx: MutationCtx,
  args: { lotId: Id<"lots">; auctionId: Id<"auctions"> },
  mode: "draft" | "published" = "draft"
): Promise<{ success: boolean }> => {
  await requireAdmin(ctx);

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) {
    throw new ConvexError("Lot not found");
  }

  if (lot.auctionId || lot.status === "assigned") {
    throw new ConvexError("This lot is already in a sale.");
  }
  if (lot.hiddenByFlags) {
    throw new ConvexError("This lot is hidden by reports.");
  }
  if (lot.status !== "approved") {
    throw new ConvexError("Only approved lots can be assigned to an auction");
  }

  const auction = await ctx.db.get("auctions", args.auctionId);
  if (!auction) {
    throw new ConvexError("Auction not found");
  }

  if (auction.status === "closed") {
    throw new ConvexError("Cannot assign lots to a closed auction");
  }
  // The lot snapshots the sale's commission: a finer rate stored on an older
  // sale is not copied (ADR 0023).
  if (auction.defaultSellerCommissionPct !== undefined) {
    assertRatePrecision(
      "This sale's seller commission",
      auction.defaultSellerCommissionPct,
      "fraction"
    );
  }
  if (auction.status !== mode) {
    throw new ConvexError(
      mode === "draft"
        ? "Choose an existing draft sale."
        : "Choose a published sale."
    );
  }
  if (mode === "published") {
    if (auction.endTime <= Date.now())
      throw new ConvexError("This sale has reached its closing time.");
    const { issues } = await checkSaleLot(
      ctx,
      lot,
      await getMinPhotosPerLot(ctx)
    );
    if (issues.length) throw new ConvexError(issues.join(". "));
  }

  const members = await readSaleLots(ctx, args.auctionId);
  if (members.length >= MAX_SALE_LOTS)
    throw new ConvexError(
      `This sale already has ${String(MAX_SALE_LOTS)} lots.`
    );
  if (mode === "draft") {
    await numberDraftLots(ctx, args.auctionId, members);
  } else {
    // Older imported sales may predate the issuance counter. Honour both
    // the highest number in the sale and the highest number ever issued.
    const highestNumber = Math.max(
      ...members.map((member) => member.lotNumber ?? 0),
      0
    );
    await preserveIssuedNumber(ctx, args.auctionId, highestNumber);
  }

  const premiumSource =
    auction.defaultBuyerPremiumPct !== undefined
      ? ("auction" as const)
      : ("platform" as const);
  const resolvedBuyerPremiumPct =
    auction.defaultBuyerPremiumPct ??
    percentToFraction(await getBuyerPremiumPct(ctx));

  const sellerProfile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", lot.sellerId))
    .unique();

  // Standing proxies from earlier assignments are cleared before the lot takes
  // its new stamp. The read fails closed, so nothing is deleted on overflow.
  const assignedAt = Math.max(Date.now(), (lot.saleAssignedAt ?? 0) + 1);
  await clearObsoleteUnstampedProxies(ctx, args.lotId, assignedAt);

  const lotNumber = await issueNextLotNumber(ctx, args.auctionId);
  await ctx.db.patch("lots", args.lotId, {
    auctionId: args.auctionId,
    saleAssignedAt: assignedAt,
    lotNumber,
    // A relisted lot starts afresh: no price or leader from its earlier sale.
    currentPrice: lot.startingPrice,
    winnerId: undefined,
    extendedEndTime: undefined,
    status: "assigned",
    closingSoonNotifiedAt: undefined,
    closingSoonCursor: undefined,
    resolvedBuyerPremiumPct,
    premiumSource,
    resolvedSellerCommissionPct: auction.defaultSellerCommissionPct,
    commissionSource:
      auction.defaultSellerCommissionPct !== undefined
        ? ("auction" as const)
        : undefined,
    sellerVatRegistered: sellerProfile?.vatRegistered,
    sellerType: sellerProfile?.sellerType,
  });
  await resetBidCount(ctx, args.lotId);
  await adjustLotStatusCounters(ctx, "approved", "assigned");
  await syncAuctionLotCount(ctx, lot, {
    status: "assigned",
    auctionId: args.auctionId,
    hiddenByFlags: lot.hiddenByFlags,
  });
  await reconcileBrowseProjection(ctx, args.lotId);
  if (mode === "published") {
    await notifyLotApprovedInSale(ctx, { ...lot, lotNumber }, auction);
    await scheduleSavedSearchAlerts(ctx, args.auctionId, args.lotId);
  }

  await logAudit(ctx, {
    action: "ADD_SALE_LOT",
    targetType: "auction",
    targetId: args.auctionId,
    details: JSON.stringify({ lotId: args.lotId, lotNumber }),
  });
  return { success: true };
};

/**
 * Assign an approved lot to an auction (admin only).
 */
export const assignLotToAuction = mutation({
  args: { lotId: v.id("lots"), auctionId: v.id("auctions") },
  returns: v.object({ success: v.boolean() }),
  handler: assignLotToAuctionHandler,
});

/** Adds a ready lot to a published sale with the next unused number. */
export const addLotToPublishedSale = mutation({
  args: { lotId: v.id("lots"), auctionId: v.id("auctions") },
  returns: v.object({ success: v.boolean() }),
  handler: (ctx, args) => assignLotToAuctionHandler(ctx, args, "published"),
});

/** Saves the exact draft order supplied by the drag or keyboard controls. */
export const reorderDraftLots = mutation({
  args: { auctionId: v.id("auctions"), lotIds: v.array(v.id("lots")) },
  returns: v.null(),
  handler: async (ctx, { auctionId, lotIds }) => {
    await requireAdmin(ctx);
    const auction = await ctx.db.get("auctions", auctionId);
    if (auction?.status !== "draft")
      throw new ConvexError("Only draft lots can be reordered.");
    const lots = await readSaleLots(ctx, auctionId);
    const ordered = new Map(lotIds.map((id, index) => [id, index]));
    if (
      lotIds.length !== lots.length ||
      ordered.size !== lots.length ||
      lots.some((lot) => !ordered.has(lot._id))
    ) {
      throw new ConvexError(
        "The sale's lots changed. Refresh the order and try again."
      );
    }
    await numberDraftLots(
      ctx,
      auctionId,
      lots.sort((a, b) => (ordered.get(a._id) ?? 0) - (ordered.get(b._id) ?? 0))
    );
    await logAudit(ctx, {
      action: "REORDER_SALE_LOTS",
      targetType: "auction",
      targetId: auctionId,
      targetCount: lots.length,
    });
    return null;
  },
});

/**
 * Admin removes a lot from its auction, returning it to the approved pool.
 * `assigned -> approved`. This is the manual "unsold lot returns for
 * reassignment" path; settlement-driven auto-unassignment is handled in step 4.
 *
 * @param ctx - Mutation context.
 * @param args - The lot to unassign.
 * @param args.lotId - The assigned lot to return to the approved pool.
 * @param args.auctionId - Sale the admin is editing (optional for older callers).
 * @returns `{ success: true }` once unassigned.
 */
export const unassignLotHandler = async (
  ctx: MutationCtx,
  args: { lotId: Id<"lots">; auctionId?: Id<"auctions"> }
): Promise<{ success: boolean }> => {
  await requireAdmin(ctx);

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) {
    throw new ConvexError("Lot not found");
  }

  if (lot.status !== "assigned" || !lot.auctionId) {
    throw new ConvexError("Only assigned lots can be unassigned");
  }
  const auctionId = lot.auctionId;
  if (args.auctionId && args.auctionId !== auctionId) {
    throw new ConvexError("This lot is no longer in this sale.");
  }
  const auction = await ctx.db.get("auctions", auctionId);
  if (
    !auction ||
    auction.status === "closed" ||
    (auction.status === "published" && lotCloseTime(lot, auction) <= Date.now())
  ) {
    throw new ConvexError(
      "This lot has reached closing and cannot be removed."
    );
  }

  if (await hasCurrentSaleBid(ctx, lot)) {
    throw new ConvexError("A lot with bids cannot be removed.");
  }

  // `saleAssignedAt` stays, so bids of an earlier sale do not count again.
  await ctx.db.patch("lots", args.lotId, {
    auctionId: undefined,
    lotNumber: undefined,
    status: "approved",
    closingSoonNotifiedAt: undefined,
    closingSoonCursor: undefined,
  });
  await adjustLotStatusCounters(ctx, "assigned", "approved");
  await syncAuctionLotCount(ctx, lot, {
    status: "approved",
    auctionId: undefined,
    hiddenByFlags: lot.hiddenByFlags,
  });

  if (auction.status === "draft") {
    const remaining = await readSaleLots(ctx, auctionId);
    if (remaining.length <= MAX_SALE_LOTS)
      await numberDraftLots(ctx, auctionId, remaining);
  } else if (lot.lotNumber !== undefined) {
    await preserveIssuedNumber(ctx, auctionId, lot.lotNumber);
  }
  await reconcileBrowseProjection(ctx, args.lotId);
  await logAudit(ctx, {
    action: "REMOVE_SALE_LOT",
    targetType: "auction",
    targetId: auctionId,
    details: JSON.stringify({ lotId: args.lotId, lotNumber: lot.lotNumber }),
  });
  return { success: true };
};

/**
 * Unassign a lot from its auction (admin only).
 */
export const unassignLot = mutation({
  args: { lotId: v.id("lots"), auctionId: v.optional(v.id("auctions")) },
  returns: v.object({ success: v.boolean() }),
  handler: unassignLotHandler,
});
