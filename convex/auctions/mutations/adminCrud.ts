import { v, ConvexError, type Infer } from "convex/values";

import { mutation } from "../../_generated/server";
import { reconcileBrowseProjection } from "../../browseProjection";
import { CLOSING_SOON_WINDOW_MS, MAX_SALE_LOTS } from "../../constants";
import { scheduleSavedSearchAlerts } from "../../lib/savedSearchSchedule";
import { emitWebhook } from "../../lib/webhookEvents";
import { requireAdmin, resolveUserId } from "../../lib/auth";
import { assertRatePrecision } from "../../lib/ratePrecision";
import {
  incrementTableValidator,
  sameIncrementTable,
  validateIncrementTable,
  type IncrementTable,
} from "../../lib/increment";
import { scheduledLotCloseTime, validateLotCloseGap } from "../../lib/lotClose";
import { getUploadRow, UPLOAD_NOT_CHECKED } from "../../lib/uploads";
import { deleteAuctionEngagementScores } from "../../lib/lotCounters";
import { settleLot } from "../internal";
import { notifyLotApprovedInSale } from "./assignment";
import { getMinPhotosPerLot } from "../../admin/platformSettings";
import { logAudit } from "../../admin_utils";
import {
  checkSaleDetails,
  checkSaleLot,
  numberDraftLots,
  readSaleLots,
} from "../saleBuilder";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

/**
 * Validator for the fields accepted by {@link createAuction}.
 *
 * Shared between the mutation definition and {@link createAuctionHandler}'s
 * argument type (via `Infer`) so Convex can infer the generated
 * `FunctionReference`'s args correctly.
 */
const createAuctionArgs = v.object({
  title: v.string(),
  location: v.optional(v.string()),
  description: v.optional(v.string()),
  bannerImage: v.optional(v.id("_storage")),
  startTime: v.number(),
  endTime: v.number(),
  defaultBuyerPremiumPct: v.optional(v.number()),
  defaultSellerCommissionPct: v.optional(v.number()),
  incrementTable: v.optional(incrementTableValidator),
  lotCloseGapSeconds: v.optional(v.number()),
});

/**
 * Arguments accepted by {@link createAuctionHandler}.
 */
export interface CreateAuctionArgs {
  title: string;
  location?: string;
  description?: string;
  bannerImage?: Id<"_storage">;
  startTime: number;
  endTime: number;
  defaultBuyerPremiumPct?: number;
  defaultSellerCommissionPct?: number;
  incrementTable?: IncrementTable;
  lotCloseGapSeconds?: number;
}

type UpdateAuctionFields = Partial<
  Omit<
    CreateAuctionArgs,
    | "defaultBuyerPremiumPct"
    | "defaultSellerCommissionPct"
    | "incrementTable"
    | "lotCloseGapSeconds"
  >
> & {
  defaultBuyerPremiumPct?: number | null;
  defaultSellerCommissionPct?: number | null;
  incrementTable?: IncrementTable | null;
  lotCloseGapSeconds?: number | null;
};

function validateSaleFields(
  args: UpdateAuctionFields,
  startTime: number,
  endTime: number
) {
  if (
    !Number.isSafeInteger(startTime) ||
    !Number.isSafeInteger(endTime) ||
    startTime <= 0 ||
    endTime <= startTime ||
    endTime > 8.64e15
  ) {
    throw new ConvexError("Closing time must be after a valid opening time.");
  }
  if (
    args.title !== undefined &&
    (!args.title.trim() || args.title.trim().length > 160)
  ) {
    throw new ConvexError("Enter a sale name of up to 160 characters.");
  }
  if (
    args.location !== undefined &&
    (!args.location.trim() || args.location.trim().length > 160)
  ) {
    throw new ConvexError("Enter a sale location of up to 160 characters.");
  }
  if (args.description !== undefined && args.description.length > 4000) {
    throw new ConvexError(
      "Sale description must be 4 000 characters or fewer."
    );
  }
  for (const [label, fee] of [
    ["Buyer premium", args.defaultBuyerPremiumPct],
    ["Seller commission", args.defaultSellerCommissionPct],
  ] as const) {
    if (fee === undefined || fee === null) continue;
    if (!Number.isFinite(fee) || fee < 0 || fee > 1) {
      throw new ConvexError("Fee defaults must be between 0 and 100 percent.");
    }
    assertRatePrecision(label, fee, "fraction");
  }
  if (args.incrementTable) validateIncrementTable(args.incrementTable);
  if (typeof args.lotCloseGapSeconds === "number") {
    validateLotCloseGap(args.lotCloseGapSeconds);
  }
}

/**
 * Rejects a new banner whose file no longer exists (a form left open long
 * enough for the upload to expire) or was not checked as an image, so a sale
 * never stores a dead or unusable reference. The sale's current banner is kept.
 *
 * @param ctx - Mutation context.
 * @param bannerImage - The banner being saved, if any.
 * @param current - The sale's current banner.
 * @throws ConvexError when the file is gone or was not checked.
 */
async function assertUsableBanner(
  ctx: MutationCtx,
  bannerImage: Id<"_storage"> | undefined,
  current?: Id<"_storage">
): Promise<void> {
  if (bannerImage === undefined || bannerImage === current) return;
  if ((await ctx.db.system.get("_storage", bannerImage)) === null) {
    throw new ConvexError(
      "That banner image is no longer available. Choose it again."
    );
  }
  const row = await getUploadRow(ctx, bannerImage);
  if (row?.checkedAs !== "sale_banner") {
    throw new ConvexError(UPLOAD_NOT_CHECKED);
  }
}

/**
 * Admin creates a new auction (container) in `draft` status.
 *
 * @param ctx - Mutation context.
 * @param args - Auction container fields.
 * @returns The id of the newly created auction.
 */
export const createAuctionHandler = async (
  ctx: MutationCtx,
  args: Infer<typeof createAuctionArgs>
): Promise<Id<"auctions">> => {
  const authUser = await requireAdmin(ctx);
  const userId = resolveUserId(authUser) ?? authUser._id;

  validateSaleFields(args, args.startTime, args.endTime);
  await assertUsableBanner(ctx, args.bannerImage);

  const now = Date.now();

  const auctionId = await ctx.db.insert("auctions", {
    title: args.title.trim(),
    location: args.location?.trim(),
    description: args.description,
    bannerImage: args.bannerImage,
    startTime: args.startTime,
    endTime: args.endTime,
    status: "draft",
    defaultBuyerPremiumPct: args.defaultBuyerPremiumPct,
    defaultSellerCommissionPct: args.defaultSellerCommissionPct,
    incrementTable: args.incrementTable,
    lotCloseGapSeconds: args.lotCloseGapSeconds,
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
  });
  await logAudit(ctx, {
    action: "CREATE_SALE",
    targetType: "auction",
    targetId: auctionId,
  });
  return auctionId;
};

/**
 * Create an auction (container) (admin only).
 */
export const createAuction = mutation({
  args: createAuctionArgs,
  returns: v.id("auctions"),
  handler: createAuctionHandler,
});

/**
 * Edits sale details while protecting open bidding and pending settlement.
 * @param ctx - Mutation context.
 * @param args - Sale ID and fields to edit.
 * @returns Success after auditing the edit.
 */
export const updateAuctionHandler = async (
  ctx: MutationCtx,
  args: { auctionId: Id<"auctions"> } & UpdateAuctionFields
): Promise<{ success: boolean }> => {
  await requireAdmin(ctx);

  const auction = await ctx.db.get("auctions", args.auctionId);
  if (!auction) throw new ConvexError("Auction not found");

  const startTime = args.startTime ?? auction.startTime;
  const endTime = args.endTime ?? auction.endTime;
  validateSaleFields(args, startTime, endTime);
  const now = Date.now();

  // Bids are judged by the table, so it is fixed once bidding opens. Sending
  // the stored table back with other edits is not a change.
  const tableChanged =
    args.incrementTable !== undefined &&
    !sameIncrementTable(
      args.incrementTable ?? undefined,
      auction.incrementTable
    );
  const biddingHasOpened =
    auction.status === "closed" ||
    (auction.status === "published" && auction.startTime <= now);
  if (tableChanged && biddingHasOpened) {
    throw new ConvexError(
      "The increment table cannot change once bidding has opened."
    );
  }

  // Buyers bid to each lot's close time, so the gap is fixed then too.
  const lotCloseGapSeconds =
    args.lotCloseGapSeconds === undefined
      ? auction.lotCloseGapSeconds
      : (args.lotCloseGapSeconds ?? undefined);
  const gapChanged = lotCloseGapSeconds !== auction.lotCloseGapSeconds;
  if (gapChanged && biddingHasOpened) {
    throw new ConvexError(
      "The closing gap cannot change once bidding has opened."
    );
  }

  let projectionLots: Id<"lots">[] = [];
  if (
    startTime !== auction.startTime ||
    endTime !== auction.endTime ||
    gapChanged
  ) {
    if (auction.status === "closed") {
      throw new ConvexError("Dates cannot change after a sale closes.");
    }
    if (auction.status === "published") {
      if (auction.endTime <= now || endTime <= now) {
        throw new ConvexError(
          "Dates cannot change once the closing time has passed."
        );
      }
      if (auction.startTime <= now && startTime !== auction.startTime) {
        throw new ConvexError(
          "Opening time cannot change once bidding has opened."
        );
      }
      if (auction.startTime <= now && endTime < auction.endTime) {
        throw new ConvexError(
          "Cannot shorten the closing time while bidding is open."
        );
      }

      const assignedLots = await ctx.db
        .query("lots")
        .withIndex("by_status_auctionId", (q) =>
          q.eq("status", "assigned").eq("auctionId", args.auctionId)
        )
        .take(MAX_SALE_LOTS + 1);
      if (assignedLots.length > MAX_SALE_LOTS) {
        throw new ConvexError(
          "This sale has too many assigned lots to change its dates safely."
        );
      }
      projectionLots = assignedLots.map((lot) => lot._id);
      for (const lot of assignedLots) {
        const oldClose = scheduledLotCloseTime(lot, auction);
        const newClose = scheduledLotCloseTime(lot, {
          endTime,
          lotCloseGapSeconds,
        });
        // A changed window cannot cut into a lot's anti-sniping extension.
        if (
          endTime !== auction.endTime &&
          lot.extendedEndTime !== undefined &&
          newClose < lot.extendedEndTime
        ) {
          throw new ConvexError(
            "Closing time cannot be before a lot's extended closing time."
          );
        }
        const extendsClose = newClose > oldClose;
        // An extension the later close overtakes (or meets) is dropped, so
        // the lot follows the sale again.
        const clearExtension =
          extendsClose &&
          lot.extendedEndTime !== undefined &&
          lot.extendedEndTime <= newClose;
        // A lot that now follows the later sale deadline gets a fresh alert,
        // but only when its close is outside the closing-soon window;
        // otherwise watchers would get a second "closing soon" alert.
        const rearmAlert =
          extendsClose &&
          (lot.extendedEndTime === undefined || clearExtension) &&
          newClose - now > CLOSING_SOON_WINDOW_MS &&
          lot.closingSoonNotifiedAt !== undefined;
        if (clearExtension || rearmAlert) {
          await ctx.db.patch("lots", lot._id, {
            ...(clearExtension && { extendedEndTime: undefined }),
            ...(rearmAlert && {
              closingSoonNotifiedAt: undefined,
              closingSoonCursor: undefined,
            }),
          });
        }
      }
    }
  }

  await assertUsableBanner(ctx, args.bannerImage, auction.bannerImage);

  await ctx.db.patch("auctions", args.auctionId, {
    ...(args.title !== undefined && { title: args.title.trim() }),
    ...(args.location !== undefined && { location: args.location.trim() }),
    ...(args.description !== undefined && { description: args.description }),
    ...(args.bannerImage !== undefined && { bannerImage: args.bannerImage }),
    ...(args.startTime !== undefined && { startTime: args.startTime }),
    ...(args.endTime !== undefined && { endTime: args.endTime }),
    ...(args.defaultBuyerPremiumPct !== undefined && {
      defaultBuyerPremiumPct: args.defaultBuyerPremiumPct ?? undefined,
    }),
    ...(args.defaultSellerCommissionPct !== undefined && {
      defaultSellerCommissionPct: args.defaultSellerCommissionPct ?? undefined,
    }),
    ...(tableChanged && {
      incrementTable: args.incrementTable ?? undefined,
    }),
    ...(gapChanged && { lotCloseGapSeconds }),
    updatedAt: Date.now(),
  });

  for (const lotId of projectionLots) {
    await reconcileBrowseProjection(ctx, lotId);
  }

  await logAudit(ctx, {
    action: "EDIT_SALE",
    targetType: "auction",
    targetId: args.auctionId,
    details: JSON.stringify({
      changedFields: Object.keys(args).filter((key) => key !== "auctionId"),
      ...(startTime !== auction.startTime && {
        previousStartTime: auction.startTime,
        startTime,
      }),
      ...(endTime !== auction.endTime && {
        previousEndTime: auction.endTime,
        endTime,
      }),
      ...(tableChanged && {
        previousIncrementTable: auction.incrementTable ?? null,
        incrementTable: args.incrementTable,
      }),
      ...(gapChanged && {
        previousLotCloseGapSeconds: auction.lotCloseGapSeconds ?? null,
        lotCloseGapSeconds: lotCloseGapSeconds ?? null,
      }),
    }),
  });

  return { success: true };
};

/**
 * Update an auction (container) (admin only).
 */
export const updateAuction = mutation({
  args: {
    auctionId: v.id("auctions"),
    title: v.optional(v.string()),
    location: v.optional(v.string()),
    description: v.optional(v.string()),
    bannerImage: v.optional(v.id("_storage")),
    startTime: v.optional(v.number()),
    endTime: v.optional(v.number()),
    defaultBuyerPremiumPct: v.optional(v.union(v.number(), v.null())),
    defaultSellerCommissionPct: v.optional(v.union(v.number(), v.null())),
    // `null` removes the table; lots then use their own `minIncrement`.
    incrementTable: v.optional(v.union(incrementTableValidator, v.null())),
    // `null` removes the gap; every lot then closes at the sale's end time.
    lotCloseGapSeconds: v.optional(v.union(v.number(), v.null())),
  },
  returns: v.object({ success: v.boolean() }),
  handler: updateAuctionHandler,
});

/**
 * Validates the current sale and every member before freezing the numbering.
 * @param ctx - Mutation context.
 * @param args - Target sale.
 * @param args.auctionId - Sale to publish.
 * @returns Success after freezing the draft order.
 */
export const publishAuctionContainerHandler = async (
  ctx: MutationCtx,
  args: { auctionId: Id<"auctions"> }
): Promise<{ success: boolean }> => {
  await requireAdmin(ctx);
  const auction = await ctx.db.get("auctions", args.auctionId);
  if (!auction) throw new ConvexError("Auction not found");
  if (auction.status !== "draft")
    throw new ConvexError("Only draft auctions can be published");

  const now = Date.now();
  const lots = await readSaleLots(ctx, args.auctionId);
  const issues = checkSaleDetails(auction, lots.length, now);
  if (issues.length) throw new ConvexError(issues.join(". "));

  const minPhotos = await getMinPhotosPerLot(ctx);
  const checks = await Promise.all(
    lots.map((lot) => checkSaleLot(ctx, lot, minPhotos))
  );
  for (const [index, check] of checks.entries()) {
    if (check.issues.length) {
      throw new ConvexError(
        `Lot ${String(index + 1)}: ${check.issues.join(", ")}`
      );
    }
  }
  await numberDraftLots(ctx, args.auctionId, lots);
  await ctx.db.patch("auctions", args.auctionId, {
    status: "published",
    updatedAt: now,
  });
  // Reconcile after numbering and publication; notices use the new numbers.
  const numbered = await readSaleLots(ctx, args.auctionId);
  for (const lot of numbered) {
    await reconcileBrowseProjection(ctx, lot._id);
    if (lot.hiddenByFlags) continue;
    await notifyLotApprovedInSale(ctx, lot, auction);
  }
  await scheduleSavedSearchAlerts(ctx, args.auctionId);
  await emitWebhook(ctx, {
    type: "sale.published",
    saleId: args.auctionId,
    occurredAt: now,
  });
  await logAudit(ctx, {
    action: "PUBLISH_SALE",
    targetType: "auction",
    targetId: args.auctionId,
    targetCount: lots.length,
  });
  return { success: true };
};

/**
 * Publish an auction (container) (admin only).
 */
export const publishAuctionContainer = mutation({
  args: { auctionId: v.id("auctions") },
  returns: v.object({ success: v.boolean() }),
  handler: publishAuctionContainerHandler,
});

/**
 * Admin closes a published auction container.
 * Transitions `published -> closed`. Any lots still `assigned` in the container
 * are settled first (reserve met -> `sold`, otherwise `unsold` and returned to
 * the reassignment pool) so closing can never strand lots in `assigned`.
 *
 * @param ctx - Mutation context.
 * @param args - Arguments including the auction id.
 * @param args.auctionId - The auction being closed.
 * @returns `{ success: true }` once closed.
 */
export const closeAuctionContainerHandler = async (
  ctx: MutationCtx,
  args: { auctionId: Id<"auctions"> }
): Promise<{ success: boolean }> => {
  await requireAdmin(ctx);

  const auction = await ctx.db.get("auctions", args.auctionId);
  if (!auction) {
    throw new ConvexError("Auction not found");
  }

  if (auction.status !== "published") {
    throw new ConvexError("Only published auctions can be closed");
  }

  const now = Date.now();
  if (auction.startTime > now) {
    throw new ConvexError(
      "A sale cannot be closed before it opens. Edit its dates to reschedule it."
    );
  }
  const assignedLots = await ctx.db
    .query("lots")
    .withIndex("by_status_auctionId", (q) =>
      q.eq("status", "assigned").eq("auctionId", args.auctionId)
    )
    .take(MAX_SALE_LOTS + 1);
  if (assignedLots.length > MAX_SALE_LOTS) {
    throw new ConvexError(
      "This sale has too many assigned lots to close manually."
    );
  }

  for (const lot of assignedLots) {
    await settleLot(ctx, lot, now);
  }

  await ctx.db.patch("auctions", args.auctionId, {
    status: "closed",
    updatedAt: now,
  });
  await deleteAuctionEngagementScores(ctx, args.auctionId);
  await logAudit(ctx, {
    action: "CLOSE_SALE",
    targetType: "auction",
    targetId: args.auctionId,
  });

  return { success: true };
};

/**
 * Close an auction (container) (admin only).
 */
export const closeAuctionContainer = mutation({
  args: { auctionId: v.id("auctions") },
  returns: v.object({ success: v.boolean() }),
  handler: closeAuctionContainerHandler,
});
