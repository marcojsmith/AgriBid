import { v, ConvexError, type ObjectType } from "convex/values";

import { mutation } from "../../_generated/server";
import { requireAdmin, getAuthenticatedUserId } from "../../lib/auth";
import {
  bindUploadsToLot,
  getUploadRow,
  UPLOAD_NOT_CHECKED,
  UPLOAD_ON_ANOTHER_LOT,
  deleteOwnedLotFile,
  NOT_YOUR_UPLOAD,
} from "../../lib/uploads";
import { syncLotPhotoSizes } from "../../lib/photoSizes";
import { provinceValidator, type Province } from "../../lib/provinces";
import { logAudit } from "../../admin_utils";
import { syncAuctionLotCount } from "../../lib/lotCounters";
import { getLotPaymentByLot } from "../../lib/lotPayments";
import {
  assertImageAnglesMatchImages,
  assertValidColdStartVideo,
  assertValidLotSpecs,
  deleteReplacedColdStartVideo,
  lotSpecEditFields,
  nullsToUndefined,
  sellerTypeValidator,
  type SellerType,
} from "../../lib/lotSpecs";
import {
  PRICE_THRESHOLD_FOR_INCREMENT,
  SMALL_INCREMENT_AMOUNT,
  LARGE_INCREMENT_AMOUNT,
  MAX_BULK_UPDATE_SIZE,
} from "../../constants";
import {
  assertAdditionalImageCap,
  assertLotOwnership,
  assertLotEditable,
  assertUploadedImageRefs,
  adjustLotStatusCounters,
  bindSellerUploads,
} from "../../lots/mutations/helpers";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { scheduleLotOutcome } from "../internal";
import { rateLimited } from "../../lib/rateLimit";
import { syncLotSearchText } from "../../lib/lotSearchText";
import { reconcileBrowseProjection } from "../../browseProjection";

/** Shown when an admin tries to set a lot to sold by hand. */
export const SOLD_ONLY_BY_SALE_MESSAGE =
  "Lots become sold only when they close or a seller accepts.";

/**
 * Lot statuses an admin may set through the legacy bulk/update mutations.
 */
type AdminLotStatus =
  | "draft"
  | "pending_review"
  | "approved"
  | "assigned"
  | "sold"
  | "unsold"
  | "rejected";

const ADMIN_LOT_STATUS_UNION = v.union(
  v.literal("draft"),
  v.literal("pending_review"),
  v.literal("approved"),
  v.literal("assigned"),
  v.literal("sold"),
  v.literal("unsold"),
  v.literal("rejected")
);

/**
 * Interface for auction update data to ensure type safety.
 */
export interface AuctionUpdates {
  title?: string;
  categoryId?: Id<"equipmentCategories">;
  make?: string;
  model?: string;
  year?: number;
  operatingHours?: number;
  location?: string;
  province?: Province;
  description?: string;
  startingPrice?: number;
  reservePrice?: number;
  durationDays?: number;
  images?: {
    front?: string;
    engine?: string;
    cabin?: string;
    rear?: string;
    additional?: string[];
  };
  conditionChecklist?: {
    engine: boolean;
    hydraulics: boolean;
    tires: boolean;
    serviceHistory: boolean;
    notes?: string;
  };
  // Derived or internal fields that might be updated internally
  currentPrice?: number;
  minIncrement?: number;
}

/**
 * Handler for updating an existing lot.
 * Performs validation, ownership checks, and recomputes derived fields.
 *
 * @param ctx - Mutation context
 * @param args - Arguments including the lot id and updates
 * @param args.lotId - The ID of the lot to update
 * @param args.updates - The updates to apply to the lot
 * @returns Object with success boolean
 */
export const updateLotHandler = async (
  ctx: MutationCtx,
  args: {
    lotId: Id<"lots">;
    updates: AuctionUpdates;
  }
) => {
  const userId = await getAuthenticatedUserId(ctx);

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) {
    throw new ConvexError("Lot not found");
  }

  assertLotOwnership(lot, userId);
  assertLotEditable(lot);

  const updates: AuctionUpdates = { ...args.updates };
  // A lot does not own its schedule; drop the legacy field rather than patch it.
  delete updates.durationDays;

  // If startingPrice is updated, recompute derived fields
  if (updates.startingPrice !== undefined) {
    updates.currentPrice = updates.startingPrice;
    updates.minIncrement =
      updates.startingPrice < PRICE_THRESHOLD_FOR_INCREMENT
        ? SMALL_INCREMENT_AMOUNT
        : LARGE_INCREMENT_AMOUNT;
  }

  // Merge images if provided to prevent overwriting other slots
  if (updates.images) {
    let existingImages: Record<string, string | string[] | undefined> = {};
    if (Array.isArray(lot.images)) {
      if (lot.images.length > 0) {
        existingImages.front = lot.images[0];
        if (lot.images.length > 1) {
          existingImages.additional = lot.images.slice(1);
        }
      }
    } else {
      existingImages = lot.images;
    }
    const mergedImages = {
      ...existingImages,
      ...updates.images,
    };

    // Kept legacy extras may exceed the usual cap; new ones may not.
    assertAdditionalImageCap(mergedImages, lot.images);
    updates.images = mergedImages;
  }

  if (updates.images) {
    await assertUploadedImageRefs(ctx, updates.images, lot.images);
    await bindSellerUploads(
      ctx,
      userId,
      args.lotId,
      { images: updates.images },
      lot
    );
  }
  // Town and province come only from the collection address once the lot
  // has one (set through `saveDraft`), so they never diverge.
  if (lot.collectionAddress !== undefined) {
    delete updates.location;
    delete updates.province;
  }

  await ctx.db.patch("lots", args.lotId, { ...updates, updatedAt: Date.now() });
  if (updates.images) await syncLotPhotoSizes(ctx, args.lotId);
  await syncLotSearchText(ctx, args.lotId);

  await logAudit(ctx, {
    action: "SELLER_UPDATE_AUCTION",
    targetId: args.lotId,
    targetType: "lot",
    details: JSON.stringify({
      sellerId: userId,
      previousStatus: lot.status,
      updates: Object.keys(updates),
    }),
  });

  return { success: true };
};

/**
 * Update a lot. Only allowed for draft lots (withdraw a pending one first).
 * Once approved, assigned, sold, or unsold - the lot is locked from seller edits.
 */
export const updateLot = mutation({
  args: {
    lotId: v.id("lots"),
    updates: v.object({
      title: v.optional(v.string()),
      categoryId: v.optional(v.id("equipmentCategories")),
      make: v.optional(v.string()),
      model: v.optional(v.string()),
      year: v.optional(v.number()),
      operatingHours: v.optional(v.number()),
      location: v.optional(v.string()),
      province: v.optional(provinceValidator),
      description: v.optional(v.string()),
      startingPrice: v.optional(v.number()),
      reservePrice: v.optional(v.number()),
      durationDays: v.optional(v.number()),
      images: v.optional(
        v.object({
          front: v.optional(v.string()),
          engine: v.optional(v.string()),
          cabin: v.optional(v.string()),
          rear: v.optional(v.string()),
          additional: v.optional(v.array(v.string())),
        })
      ),
      conditionChecklist: v.optional(
        v.object({
          engine: v.boolean(),
          hydraulics: v.boolean(),
          tires: v.boolean(),
          serviceHistory: v.boolean(),
          notes: v.optional(v.string()),
        })
      ),
    }),
  },
  returns: v.object({ success: v.boolean() }),
  handler: rateLimited("lot_edit", updateLotHandler),
});

/**
 * Whether a status change would put a lot into review or approval without
 * the seller's submit checks (draft or not-approved to review or approved).
 * @param oldStatus - The lot's status now.
 * @param newStatus - The requested status, if any.
 * @returns True when the change would skip the submit checks.
 */
function skipsSubmitGate(
  oldStatus: Doc<"lots">["status"],
  newStatus: AdminLotStatus | undefined
): boolean {
  return (
    (oldStatus === "draft" || oldStatus === "rejected") &&
    (newStatus === "pending_review" || newStatus === "approved")
  );
}

/**
 * Refuses an admin status change that would skip the seller's submit checks.
 * @param oldStatus - The lot's status now.
 * @param newStatus - The requested status, if any.
 * @throws ConvexError when the change would skip the submit checks.
 */
function assertAdminStatusChangeAllowed(
  oldStatus: Doc<"lots">["status"],
  newStatus: AdminLotStatus | undefined
): void {
  if (skipsSubmitGate(oldStatus, newStatus)) {
    throw new ConvexError(
      "A draft or not-approved lot goes to review only when the seller sends it."
    );
  }
}

/**
 * Whether a forced End Unsold ends a sale that bidders or watchers were part
 * of. Only a lot in a sale (or awaiting the seller's decision) has outcome
 * notices to send; any other lot's stale settle marker must not re-notify.
 *
 * @param oldStatus - The lot's status before the admin change.
 * @returns True when the lot was assigned or under consideration.
 */
function endsSaleAsUnsold(oldStatus: Doc<"lots">["status"]): boolean {
  return oldStatus === "assigned" || oldStatus === "under_consideration";
}

/**
 * Handler for admin-initiated lot updates.
 *
 * @param ctx - Mutation context
 * @param args - Arguments including the lot id and updates
 * @param args.lotId - The ID of the lot to update
 * @param args.updates - The updates to apply
 * @param args.updates.title - New title for the lot
 * @param args.updates.categoryId - New category ID
 * @param args.updates.make - New make
 * @param args.updates.model - New model
 * @param args.updates.year - New year
 * @param args.updates.operatingHours - New operating hours
 * @param args.updates.location - New location
 * @param args.updates.province - New province
 * @param args.updates.clearProvince - Remove the lot's province (cannot be combined with `province`)
 * @param args.updates.description - New description
 * @param args.updates.startingPrice - New starting price
 * @param args.updates.reservePrice - New reserve price
 * @param args.updates.status - New status
 * @param args.updates.currentPrice - New current price
 * @returns Object with success boolean
 */
export const adminUpdateLotHandler = async (
  ctx: MutationCtx,
  args: {
    lotId: Id<"lots">;
    updates: {
      title?: string;
      categoryId?: Id<"equipmentCategories">;
      make?: string;
      model?: string;
      year?: number;
      operatingHours?: number;
      location?: string;
      province?: Province;
      clearProvince?: boolean;
      description?: string;
      startingPrice?: number;
      reservePrice?: number;
      status?: AdminLotStatus;
      currentPrice?: number;
    } & ObjectType<typeof lotSpecEditFields>;
  }
) => {
  await requireAdmin(ctx);

  if (args.updates.clearProvince && args.updates.province) {
    throw new ConvexError("Cannot set and clear the province in one update");
  }

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) throw new ConvexError("Lot not found");

  assertValidLotSpecs(nullsToUndefined(args.updates));
  assertImageAnglesMatchImages(args.updates.imageAngles, lot.images);
  // Re-attaching the video the lot already has is a no-op, not re-validated.
  if (args.updates.coldStartVideo !== lot.coldStartVideo) {
    await assertValidColdStartVideo(ctx, args.updates.coldStartVideo);
    if (args.updates.coldStartVideo) {
      const row = await getUploadRow(ctx, args.updates.coldStartVideo);
      if (row?.lotId !== lot._id) {
        if (
          row?.checkedAs !== "cold_start_video" ||
          row.versionOf !== undefined
        ) {
          throw new ConvexError(UPLOAD_NOT_CHECKED);
        }
        if (row.lotId !== undefined) {
          throw new ConvexError(UPLOAD_ON_ANOTHER_LOT);
        }
        // Recorded so another lot's cleanup can't delete the file.
        await ctx.db.patch("uploads", row._id, { lotId: lot._id });
      }
    }
  }

  const oldStatus = lot.status;
  const newStatus = args.updates.status;

  // A lot under consideration only leaves it through Accept / Decline / expiry,
  // which settle fees, counters and notifications exactly once.
  if (oldStatus === "under_consideration" && newStatus !== undefined) {
    throw new ConvexError(
      "This lot is under consideration. Accept or decline the top bid instead."
    );
  }

  // A lot becomes sold only through settlement or a seller's accept: that is
  // what creates the buyer's payment record and fees.
  if (newStatus === "sold" && oldStatus !== "sold") {
    throw new ConvexError(SOLD_ONLY_BY_SALE_MESSAGE);
  }
  // A sold lot with a payment record keeps its sale: moving it back would leave
  // the buyer owing money (and a credited deposit) for a lot that isn't sold,
  // and changing its price would break the amounts they were asked to pay.
  if (
    oldStatus === "sold" &&
    (args.updates.currentPrice !== undefined ||
      args.updates.reservePrice !== undefined) &&
    (await getLotPaymentByLot(ctx, lot._id))
  ) {
    throw new ConvexError(
      "This lot has a payment record. Its price can't be changed after sale."
    );
  }
  if (
    oldStatus === "sold" &&
    newStatus !== undefined &&
    newStatus !== "sold" &&
    (await getLotPaymentByLot(ctx, lot._id))
  ) {
    throw new ConvexError(
      "This lot has a payment record. Its status can't be changed after sale."
    );
  }

  // Draft and not-approved lots reach review only through the seller's
  // submit (photos, category, address checks); an admin can't skip them.
  assertAdminStatusChangeAllowed(oldStatus, newStatus);
  const unsoldAt =
    newStatus === "unsold" && oldStatus !== "unsold" ? Date.now() : undefined;

  const { clearProvince, coldStartVideo, ...fieldUpdates } = args.updates;
  // Town and province come only from the collection address once the lot
  // has one, for admins too.
  const addressed = lot.collectionAddress !== undefined;
  if (addressed) {
    delete fieldUpdates.location;
    delete fieldUpdates.province;
  }
  // A `null` spec removes it (patching with `undefined` unsets the field).
  const specsPatch = nullsToUndefined(fieldUpdates);
  const patchData: typeof specsPatch & {
    coldStartVideo?: Id<"_storage">;
    hiddenByFlags?: boolean;
    currentPrice?: number;
    minIncrement?: number;
    settledAt?: number;
    winnerId?: string;
  } = {
    ...specsPatch,
  };
  if (unsoldAt !== undefined) {
    patchData.settledAt = unsoldAt;
    patchData.winnerId = undefined;
  }
  // `null` removes the video (patching with `undefined` unsets the field).
  if (coldStartVideo !== undefined) {
    patchData.coldStartVideo = coldStartVideo ?? undefined;
  }
  // Patching a field with `undefined` removes it from the document.
  if (clearProvince && !addressed) {
    patchData.province = undefined;
  }
  if (
    oldStatus === "pending_review" &&
    newStatus &&
    newStatus !== "pending_review"
  ) {
    patchData.hiddenByFlags = false;
  }

  // If admin updates startingPrice for pre-live lots, recompute derived fields
  if (
    args.updates.startingPrice !== undefined &&
    (lot.status === "draft" || lot.status === "pending_review")
  ) {
    patchData.currentPrice = args.updates.startingPrice;
    patchData.minIncrement =
      args.updates.startingPrice < PRICE_THRESHOLD_FOR_INCREMENT
        ? SMALL_INCREMENT_AMOUNT
        : LARGE_INCREMENT_AMOUNT;
  }

  await ctx.db.patch("lots", args.lotId, patchData);
  await syncLotSearchText(ctx, args.lotId);
  await deleteReplacedColdStartVideo(ctx, lot, coldStartVideo);

  if (newStatus && oldStatus !== newStatus) {
    await adjustLotStatusCounters(ctx, oldStatus, newStatus);
  }
  await syncAuctionLotCount(ctx, lot, {
    status: newStatus ?? oldStatus,
    auctionId: lot.auctionId,
    hiddenByFlags: patchData.hiddenByFlags ?? lot.hiddenByFlags,
  });
  if (newStatus !== undefined) {
    await reconcileBrowseProjection(ctx, args.lotId);
  }
  if (unsoldAt !== undefined && endsSaleAsUnsold(oldStatus)) {
    await scheduleLotOutcome(ctx, lot, unsoldAt, { status: "unsold" });
  }

  await logAudit(ctx, {
    action: "UPDATE_AUCTION",
    targetId: args.lotId,
    targetType: "lot",
    details: JSON.stringify(args.updates),
  });

  return { success: true };
};

export const adminUpdateLot = mutation({
  args: {
    lotId: v.id("lots"),
    updates: v.object({
      title: v.optional(v.string()),
      categoryId: v.optional(v.id("equipmentCategories")),
      make: v.optional(v.string()),
      model: v.optional(v.string()),
      year: v.optional(v.number()),
      operatingHours: v.optional(v.number()),
      location: v.optional(v.string()),
      province: v.optional(provinceValidator),
      clearProvince: v.optional(v.boolean()),
      description: v.optional(v.string()),
      startingPrice: v.optional(v.number()),
      reservePrice: v.optional(v.number()),
      status: v.optional(ADMIN_LOT_STATUS_UNION),
      currentPrice: v.optional(v.number()),
      ...lotSpecEditFields,
    }),
  },
  returns: v.object({ success: v.boolean() }),
  handler: adminUpdateLotHandler,
});

/**
 * Handler for the admin correction of a lot's snapshotted seller VAT status and
 * type. Omitted fields are left unchanged. Profile edits never touch assigned
 * lots, so this is how an admin fixes a single lot.
 *
 * @param ctx - Mutation context
 * @param args - Arguments
 * @param args.lotId - The lot to correct
 * @param args.sellerVatRegistered - New VAT-registration snapshot
 * @param args.sellerType - New seller-type snapshot
 * @returns Object with success boolean
 */
export const adminSetLotSellerVatHandler = async (
  ctx: MutationCtx,
  args: {
    lotId: Id<"lots">;
    sellerVatRegistered?: boolean;
    sellerType?: SellerType;
  }
): Promise<{ success: boolean }> => {
  await requireAdmin(ctx);

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) throw new ConvexError("Lot not found");

  const patch = {
    ...(args.sellerVatRegistered !== undefined && {
      sellerVatRegistered: args.sellerVatRegistered,
    }),
    ...(args.sellerType !== undefined && { sellerType: args.sellerType }),
  };
  if (Object.keys(patch).length === 0) {
    throw new ConvexError("Provide a VAT status or seller type to set");
  }

  await ctx.db.patch("lots", args.lotId, patch);

  await logAudit(ctx, {
    action: "UPDATE_LOT_SELLER_VAT",
    targetId: args.lotId,
    targetType: "lot",
    details: JSON.stringify({
      before: {
        sellerVatRegistered: lot.sellerVatRegistered,
        sellerType: lot.sellerType,
      },
      after: {
        sellerVatRegistered:
          args.sellerVatRegistered ?? lot.sellerVatRegistered,
        sellerType: args.sellerType ?? lot.sellerType,
      },
    }),
  });

  return { success: true };
};

/**
 * Admin: set a lot's snapshotted seller VAT status and seller type.
 */
export const adminSetLotSellerVat = mutation({
  args: {
    lotId: v.id("lots"),
    sellerVatRegistered: v.optional(v.boolean()),
    sellerType: v.optional(sellerTypeValidator),
  },
  returns: v.object({ success: v.boolean() }),
  handler: adminSetLotSellerVatHandler,
});

/**
 * Bulk update multiple lots (admin only).
 * @param ctx - The mutation context.
 * @param args - The arguments for bulk update.
 * @param args.lotIds - The IDs of the lots to update
 * @param args.updates - The updates to apply
 * @param args.updates.status - New status
 * @param args.updates.startingPrice - New starting price
 * @returns Promise<{ success: boolean; updated: Id<"lots">[]; skipped: Id<"lots">[] }>
 */
export const bulkUpdateLotsHandler = async (
  ctx: MutationCtx,
  args: {
    lotIds: Id<"lots">[];
    updates: {
      status?: AdminLotStatus;
      startingPrice?: number;
    };
  }
) => {
  await requireAdmin(ctx);

  if (args.lotIds.length > MAX_BULK_UPDATE_SIZE) {
    throw new ConvexError(
      `Bulk update exceeds limit of ${MAX_BULK_UPDATE_SIZE.toString()} lots`
    );
  }

  const updated: Id<"lots">[] = [];
  const skipped: Id<"lots">[] = [];
  for (const id of args.lotIds) {
    const lot = await ctx.db.get("lots", id);
    if (lot) {
      const oldStatus = lot.status;
      const newStatus = args.updates.status;

      // Lots under consideration only settle through Accept / Decline / expiry.
      if (oldStatus === "under_consideration" && newStatus !== undefined) {
        skipped.push(id);
        continue;
      }

      // Lots become sold only through settlement or a seller's accept.
      if (newStatus === "sold" && oldStatus !== "sold") {
        skipped.push(id);
        continue;
      }
      // Drafts and not-approved lots reach review only through submit.
      if (skipsSubmitGate(oldStatus, newStatus)) {
        skipped.push(id);
        continue;
      }
      // Sold lots with a payment record keep their sale (see adminUpdateLot).
      if (
        oldStatus === "sold" &&
        newStatus !== undefined &&
        newStatus !== "sold" &&
        (await getLotPaymentByLot(ctx, id))
      ) {
        skipped.push(id);
        continue;
      }

      const patchData: typeof args.updates & {
        currentPrice?: number;
        minIncrement?: number;
        hiddenByFlags?: boolean;
        settledAt?: number;
        winnerId?: string;
      } = { ...args.updates };
      const unsoldAt =
        newStatus === "unsold" && oldStatus !== "unsold"
          ? Date.now()
          : undefined;
      if (unsoldAt !== undefined) {
        patchData.settledAt = unsoldAt;
        patchData.winnerId = undefined;
      }
      if (
        args.updates.startingPrice !== undefined &&
        (lot.status === "draft" || lot.status === "pending_review")
      ) {
        patchData.currentPrice = args.updates.startingPrice;
        patchData.minIncrement =
          args.updates.startingPrice < PRICE_THRESHOLD_FOR_INCREMENT
            ? SMALL_INCREMENT_AMOUNT
            : LARGE_INCREMENT_AMOUNT;
      }
      if (
        oldStatus === "pending_review" &&
        newStatus &&
        newStatus !== "pending_review"
      ) {
        patchData.hiddenByFlags = false;
      }

      await ctx.db.patch("lots", id, patchData);
      updated.push(id);

      if (newStatus && oldStatus !== newStatus) {
        await adjustLotStatusCounters(ctx, oldStatus, newStatus);
      }
      await syncAuctionLotCount(ctx, lot, {
        status: newStatus ?? oldStatus,
        auctionId: lot.auctionId,
        hiddenByFlags: patchData.hiddenByFlags ?? lot.hiddenByFlags,
      });
      if (newStatus !== undefined) {
        await reconcileBrowseProjection(ctx, id);
      }
      if (unsoldAt !== undefined && endsSaleAsUnsold(oldStatus)) {
        await scheduleLotOutcome(ctx, lot, unsoldAt, { status: "unsold" });
      }
    } else {
      skipped.push(id);
    }
  }

  await logAudit(ctx, {
    action: "BULK_UPDATE_AUCTIONS",
    targetId: args.lotIds.join(","),
    targetType: "lot",
    targetCount: updated.length,
    details: JSON.stringify({
      requestedCount: args.lotIds.length,
      updatedCount: updated.length,
      skippedCount: skipped.length,
      updates: Object.keys(args.updates),
      preview: updated.slice(0, 3),
    }),
  });

  return { success: true, updated, skipped };
};

export const bulkUpdateLots = mutation({
  args: {
    lotIds: v.array(v.id("lots")),
    updates: v.object({
      status: v.optional(ADMIN_LOT_STATUS_UNION),
      startingPrice: v.optional(v.number()),
    }),
  },
  returns: v.object({
    success: v.boolean(),
    updated: v.array(v.id("lots")),
    skipped: v.array(v.id("lots")),
  }),
  handler: bulkUpdateLotsHandler,
});

/**
 * Handler for updating a lot's condition report.
 *
 * @param ctx - Mutation context
 * @param args - Arguments including the lot id and typed storageId
 * @param args.lotId - The ID of the lot
 * @param args.storageId - The storage ID of the report
 * @returns Object with success boolean
 */
export const updateConditionReportHandler = async (
  ctx: MutationCtx,
  args: { lotId: Id<"lots">; storageId: Id<"_storage"> }
) => {
  const userId = await getAuthenticatedUserId(ctx);

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) {
    throw new ConvexError("Lot not found");
  }

  assertLotOwnership(lot, userId);
  assertLotEditable(lot);

  // The report must be the seller's own upload; it is bound to this lot.
  await bindUploadsToLot(ctx, {
    userId,
    lotId: args.lotId,
    refs: [args.storageId],
    existingRefs: lot.conditionReportUrl ? [lot.conditionReportUrl] : [],
    kind: "condition_report",
    notOwnedMessage: NOT_YOUR_UPLOAD,
  });

  if (lot.conditionReportUrl && lot.conditionReportUrl !== args.storageId) {
    await deleteOwnedLotFile(
      ctx,
      lot,
      lot.conditionReportUrl,
      "old condition report"
    );
  }

  await ctx.db.patch("lots", args.lotId, {
    conditionReportUrl: args.storageId,
  });

  return { success: true };
};

/**
 * Upload a condition report PDF for a lot.
 */
export const uploadConditionReport = mutation({
  args: {
    lotId: v.id("lots"),
    storageId: v.id("_storage"),
  },
  returns: v.object({ success: v.boolean() }),
  handler: rateLimited("lot_edit", updateConditionReportHandler),
});
