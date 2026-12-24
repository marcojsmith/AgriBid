import { v, ConvexError, type ObjectType } from "convex/values";

import { mutation } from "../../_generated/server";
import {
  requireAuth,
  requireProfile,
  getAuthenticatedUserId,
} from "../../lib/auth";
import { normalizeImages } from "../../lib/storage";
import { provinceValidator, type Province } from "../../lib/provinces";
import { reserveChoiceValidator, type ReserveChoice } from "../../lib/reserve";
import { syncLotPhotoSizes } from "../../lib/photoSizes";
import { deleteOwnedLotFile } from "../../lib/uploads";
import { updateCounter } from "../../admin_utils";
import {
  adjustLotStatusCounters,
  assertLotEditable,
  assertLotOwnership,
  assertAdditionalImageCap,
  assertRejectedLotReopenable,
  assertUploadedImageRefs,
  bindSellerUploads,
  buildLotTitle,
} from "../../lots/mutations/helpers";
import { sendLotForApproval } from "../../lots/mutations/lifecycle";
import {
  collectionAddressValidator,
  encryptCollectionAddress,
  normalizeCollectionAddress,
  type CollectionAddress,
} from "../../lib/lotAddress";
import {
  MAX_ADDITIONAL_IMAGES,
  PRICE_THRESHOLD_FOR_INCREMENT,
  SMALL_INCREMENT_AMOUNT,
  LARGE_INCREMENT_AMOUNT,
  LOT_CREATION_COOLDOWN_MS,
  MAX_DRAFTS_PER_USER,
} from "../../constants";
import {
  assertImageAnglesMatchImages,
  assertValidColdStartVideo,
  assertValidLotSpecs,
  collectImageRefs,
  deleteReplacedColdStartVideo,
  lotSpecEditFields,
  lotSpecFields,
  nullsToUndefined,
} from "../../lib/lotSpecs";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { limitCaller, rateLimited } from "../../lib/rateLimit";
import { syncLotSearchText } from "../../lib/lotSearchText";

/** Optional machine spec fields accepted by lot creation and draft saving. */
type LotSpecArgs = ObjectType<typeof lotSpecFields>;

/** Spec fields accepted by draft edits: `null` removes the saved value. */
type LotSpecEditArgs = ObjectType<typeof lotSpecEditFields>;

/**
 * Picks the provided (defined) spec fields from mutation args so they can be
 * spread into a db insert.
 * @param args - Mutation args that may carry spec fields.
 * @returns Only the spec fields that were provided.
 */
function pickSpecFields(args: LotSpecArgs): LotSpecArgs {
  return {
    ...(args.powerKw !== undefined && { powerKw: args.powerKw }),
    ...(args.drive !== undefined && { drive: args.drive }),
    ...(args.transmission !== undefined && {
      transmission: args.transmission,
    }),
    ...(args.frontTyrePct !== undefined && {
      frontTyrePct: args.frontTyrePct,
    }),
    ...(args.rearTyrePct !== undefined && { rearTyrePct: args.rearTyrePct }),
    ...(args.serialNumber !== undefined && {
      serialNumber: args.serialNumber,
    }),
    ...(args.coldStartVideo !== undefined && {
      coldStartVideo: args.coldStartVideo,
    }),
    ...(args.imageAngles !== undefined && { imageAngles: args.imageAngles }),
  };
}

/**
 * Lot fields written for a chosen collection address: the encrypted address
 * plus its town and province on the public `location` / `province`.
 * @param address - The address from the wizard (validated and cleaned here).
 * @returns The fields to write on the lot.
 */
async function addressFields(address: CollectionAddress): Promise<{
  collectionAddress: string;
  location: string;
  province: Province;
}> {
  const clean = normalizeCollectionAddress(address);
  return {
    collectionAddress: await encryptCollectionAddress(clean),
    location: clean.town,
    province: clean.province,
  };
}

/**
 * Deletes the photos a draft save replaced or removed, in the same
 * transaction: only files the seller uploaded that are bound to this lot
 * (legacy, imported and other people's files stay in storage).
 * @param ctx - Mutation context.
 * @param lot - The lot before the save.
 * @param next - The images being saved.
 */
async function deleteRemovedPhotos(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  next: Doc<"lots">["images"]
): Promise<void> {
  const kept = new Set(collectImageRefs(next));
  const removed = new Set(
    collectImageRefs(lot.images).filter((ref) => !kept.has(ref))
  );
  for (const ref of removed) {
    await deleteOwnedLotFile(ctx, lot, ref, "replaced lot photo");
  }
}

/**
 * Whether the seller already has the maximum number of drafts. The cap
 * limits creating new drafts only: withdrawing a lot or reopening a
 * not-approved one may take a seller over it. Reads at most the cap.
 * @param ctx - Mutation context.
 * @param userId - The seller.
 * @returns True when no new draft may be created.
 */
async function hasReachedDraftCap(
  ctx: MutationCtx,
  userId: string
): Promise<boolean> {
  const drafts = await ctx.db
    .query("lots")
    .withIndex("by_seller_status", (q) =>
      q.eq("sellerId", userId).eq("status", "draft")
    )
    .take(MAX_DRAFTS_PER_USER);
  return drafts.length >= MAX_DRAFTS_PER_USER;
}

/**
 * Handler for generating a storage upload URL.
 * @param ctx - The mutation context.
 * @returns Promise<string>
 */
export const generateUploadUrlHandler = async (ctx: MutationCtx) => {
  await requireAuth(ctx);
  return await ctx.storage.generateUploadUrl();
};

export const generateUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: rateLimited("upload_url", generateUploadUrlHandler),
});

/**
 * Handler for creating a new lot.
 * @param ctx - The mutation context.
 * @param args - The arguments for creating a lot.
 * @param args.title - The title of the listing.
 * @param args.categoryId - The ID of the category for the listing.
 * @param args.make - The make of the equipment.
 * @param args.model - The model of the equipment.
 * @param args.year - The year of the equipment.
 * @param args.operatingHours - The operating hours of the equipment.
 * @param args.location - The location of the equipment.
 * @param args.province - The province the equipment is in (required unless a draft).
 * @param args.description - The description of the listing.
 * @param args.startingPrice - The starting price of the listing.
 * @param args.reservePrice - The reserve price of the listing.
 * @param args.durationDays - Deprecated, ignored: admins set dates via the sale.
 * @param args.images - The images for the listing.
 * @param args.images.front - The front image of the equipment.
 * @param args.images.engine - The engine image of the equipment.
 * @param args.images.cabin - The cabin image of the equipment.
 * @param args.images.rear - The rear image of the equipment.
 * @param args.images.additional - Additional images of the equipment.
 * @param args.conditionChecklist - The condition checklist for the equipment.
 * @param args.conditionChecklist.engine - The condition of the engine.
 * @param args.conditionChecklist.hydraulics - The condition of the hydraulics.
 * @param args.conditionChecklist.tires - The condition of the tires.
 * @param args.conditionChecklist.serviceHistory - The service history of the equipment.
 * @param args.conditionChecklist.notes - Additional notes on the condition.
 * @param args.collectionAddress - Where the machine stands (encrypted; sets town and province).
 * @param args.isDraft - Whether the listing is a draft. Non-draft lots go
 *   through the same checks as `submitLotForReview`.
 * @param args.startTime - Legacy scheduling field; accepted but not persisted on the lot.
 * @returns Promise<Id<"lots">>
 */
export const createLotHandler = async (
  ctx: MutationCtx,
  args: {
    title: string;
    categoryId: Id<"equipmentCategories">;
    make: string;
    model: string;
    year: number;
    operatingHours: number;
    location: string;
    province?: Province;
    description: string;
    startingPrice: number;
    reservePrice: number;
    durationDays?: number;
    images: {
      front?: string;
      engine?: string;
      cabin?: string;
      rear?: string;
      additional?: string[];
    };
    conditionChecklist: {
      engine: boolean;
      hydraulics: boolean;
      tires: boolean;
      serviceHistory: boolean;
      notes?: string;
    };
    collectionAddress?: CollectionAddress;
    isDraft?: boolean;
    startTime?: number;
  } & LotSpecArgs
) => {
  const userId = await getAuthenticatedUserId(ctx);

  const { isDraft } = args;

  // Rate limiting: check last lot creation time
  const now = Date.now();
  const recentLot = await ctx.db
    .query("lots")
    .withIndex("by_seller_createdAt", (q) =>
      q.eq("sellerId", userId).gte("createdAt", now - LOT_CREATION_COOLDOWN_MS)
    )
    .first();
  if (recentLot !== null) {
    throw new ConvexError(
      "You're creating listings too quickly. Please wait a moment before trying again."
    );
  }

  // Draft cap: max MAX_DRAFTS_PER_USER drafts per user
  if (isDraft) {
    if (await hasReachedDraftCap(ctx, userId)) {
      throw new ConvexError(
        `You have reached the maximum of ${MAX_DRAFTS_PER_USER.toString()} drafts. Please submit or delete an existing draft before creating a new one.`
      );
    }
  }

  const images = { ...args.images };
  if (images.additional && images.additional.length > MAX_ADDITIONAL_IMAGES) {
    if (isDraft) {
      // If draft, truncate to max allowed
      images.additional = images.additional.slice(0, MAX_ADDITIONAL_IMAGES);
    } else {
      throw new ConvexError(
        `Additional images limit exceeded (max ${MAX_ADDITIONAL_IMAGES.toString()})`
      );
    }
  }

  // Validate categoryId exists
  const category = await ctx.db.get("equipmentCategories", args.categoryId);
  if (!category) {
    throw new ConvexError("Invalid categoryId: Category not found");
  }

  const normalizedImages = normalizeImages(images);

  assertValidLotSpecs(args);
  assertImageAnglesMatchImages(args.imageAngles, normalizedImages);
  await assertUploadedImageRefs(ctx, normalizedImages);
  await assertValidColdStartVideo(ctx, args.coldStartVideo);

  const address = args.collectionAddress
    ? await addressFields(args.collectionAddress)
    : undefined;
  const title = args.title.trim() || buildLotTitle(args.make, args.model);

  // A lot does not own a schedule; the parent auction does. `durationDays` and
  // `startTime` are deprecated and intentionally not persisted on the lot.
  // Every lot starts as a draft; a non-draft one is then sent for approval
  // through the same checks as `submitLotForReview`.
  const lotId = await ctx.db.insert("lots", {
    title,
    categoryId: args.categoryId,
    make: args.make,
    model: args.model,
    year: args.year,
    operatingHours: args.operatingHours,
    location: args.location,
    ...(args.province && { province: args.province }),
    ...address,
    description: args.description,
    startingPrice: args.startingPrice,
    reservePrice: args.reservePrice,
    images: normalizedImages,
    conditionChecklist: args.conditionChecklist,
    ...pickSpecFields(args),
    sellerId: userId,
    status: "draft",
    currentPrice: args.startingPrice,
    minIncrement:
      args.startingPrice < PRICE_THRESHOLD_FOR_INCREMENT
        ? SMALL_INCREMENT_AMOUNT
        : LARGE_INCREMENT_AMOUNT,
    createdAt: now,
    updatedAt: now,
  });

  await bindSellerUploads(ctx, userId, lotId, {
    images: normalizedImages,
    coldStartVideo: args.coldStartVideo,
  });
  await syncLotPhotoSizes(ctx, lotId);
  await updateCounter(ctx, "lots", "total", 1);
  await updateCounter(ctx, "lots", "draft", 1);

  // A draft isn't a real "listing" event yet; `sendLotForApproval` logs
  // `listing_created` and gives a first-time seller their slug.
  // Sending it for approval refreshes the search text itself.
  if (isDraft) {
    await syncLotSearchText(ctx, lotId);
  } else {
    const inserted = await ctx.db.get("lots", lotId);
    if (!inserted) throw new ConvexError("Lot not found");
    await sendLotForApproval(ctx, userId, inserted);
  }

  return lotId;
};

/**
 * Generic lot creation mutation.
 * Supports creating either a draft or a pending_review lot.
 */
export const createLot = mutation({
  args: {
    title: v.string(),
    categoryId: v.id("equipmentCategories"),
    make: v.string(),
    model: v.string(),
    year: v.number(),
    operatingHours: v.number(),
    location: v.string(),
    province: v.optional(provinceValidator),
    description: v.string(),
    startingPrice: v.number(),
    reservePrice: v.number(),
    /** Deprecated, ignored: admins set dates via the sale. */
    durationDays: v.optional(v.number()),
    images: v.object({
      front: v.optional(v.string()),
      engine: v.optional(v.string()),
      cabin: v.optional(v.string()),
      rear: v.optional(v.string()),
      additional: v.optional(v.array(v.string())),
    }),
    conditionChecklist: v.object({
      engine: v.boolean(),
      hydraulics: v.boolean(),
      tires: v.boolean(),
      serviceHistory: v.boolean(),
      notes: v.optional(v.string()),
    }),
    collectionAddress: v.optional(collectionAddressValidator),
    isDraft: v.optional(v.boolean()),
    /** Deprecated, ignored: admins set dates via the sale. */
    startTime: v.optional(v.number()),
    ...lotSpecFields,
  },
  returns: v.id("lots"),
  handler: async (ctx, args) => {
    // Sending straight for approval counts like `submitLotForReview`.
    if (!args.isDraft) await limitCaller(ctx, "lot_submit");
    return await createLotHandler(ctx, args);
  },
});

/**
 * Handler for saving a draft lot (the Sell wizard saves as you go).
 * Allows partial updates at any step: a new draft needs no fields at all, and
 * `updatedAt` is stamped on every save ("Draft saved <time>"). Editing a
 * not-approved (`rejected`) lot moves it back to `draft`, keeping its reason
 * until it is sent again. When no title is sent but make or model are, the
 * title is rebuilt from make and model.
 * @param ctx - The mutation context.
 * @param args - The arguments for saving a draft.
 * @param args.lotId - The ID of the lot to update (optional).
 * @param args.title - The title of the listing (optional for drafts).
 * @param args.categoryId - The ID of the category for the listing (optional for drafts).
 * @param args.make - The make of the equipment (optional for drafts).
 * @param args.model - The model of the equipment (optional for drafts).
 * @param args.year - The year of the equipment (optional for drafts).
 * @param args.operatingHours - The operating hours of the equipment (optional for drafts).
 * @param args.location - The location of the equipment (optional for drafts).
 * @param args.province - The province the equipment is in (optional for drafts).
 * @param args.description - The description of the listing (optional for drafts).
 * @param args.startingPrice - The starting price of the listing (optional for drafts).
 * @param args.reservePrice - The reserve price of the listing (optional for drafts).
 * @param args.durationDays - Legacy listing duration; accepted but not persisted on the lot.
 * @param args.images - The images for the listing (optional for drafts).
 * @param args.images.front - The front image of the equipment.
 * @param args.images.engine - The engine image of the equipment.
 * @param args.images.cabin - The cabin image of the equipment.
 * @param args.images.rear - The rear image of the equipment.
 * @param args.images.additional - Additional images of the equipment.
 * @param args.conditionChecklist - The condition checklist for the equipment (optional for drafts).
 * @param args.conditionChecklist.engine - The condition of the engine.
 * @param args.conditionChecklist.hydraulics - The condition of the hydraulics.
 * @param args.conditionChecklist.tires - The condition of the tires.
 * @param args.conditionChecklist.serviceHistory - The service history of the equipment.
 * @param args.conditionChecklist.notes - Additional notes on the condition.
 * @param args.startTime - Legacy scheduling field; accepted but not persisted on the lot.
 * @param args.collectionAddress - Where the machine stands; `null` clears it
 *   (and the town and province copied from it).
 * @param args.reserveChoice - "Set a reserve" or "No reserve", kept apart from
 *   the amount so an unfinished reserve is not read back as no reserve.
 * @returns Promise<Id<"lots">>
 */
export const saveDraftHandler = async (
  ctx: MutationCtx,
  args: {
    lotId?: string;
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
    startTime?: number;
    collectionAddress?: CollectionAddress | null;
    reserveChoice?: ReserveChoice;
  } & LotSpecEditArgs
) => {
  // Drafts may be saved before the ID check (owner decision 2026-11-29);
  // sending for approval requires it (`requireSellerDetails`).
  const { userId } = await requireProfile(ctx);

  const { lotId, collectionAddress, ...restArgs } = args;
  const now = Date.now();
  const address =
    collectionAddress === undefined || collectionAddress === null
      ? undefined
      : await addressFields(collectionAddress);

  // Rate limiting: check last lot creation time (only for new drafts)
  if (!lotId) {
    const recentLot = await ctx.db
      .query("lots")
      .withIndex("by_seller_createdAt", (q) =>
        q
          .eq("sellerId", userId)
          .gte("createdAt", now - LOT_CREATION_COOLDOWN_MS)
      )
      .first();
    if (recentLot !== null) {
      throw new ConvexError(
        "You're creating listings too quickly. Please wait a moment before trying again."
      );
    }
  }

  // A new draft's extra photos are capped (truncated). An existing lot is
  // never truncated: see `assertAdditionalImageCap` below.
  if (
    !lotId &&
    restArgs.images?.additional &&
    restArgs.images.additional.length > MAX_ADDITIONAL_IMAGES
  ) {
    restArgs.images.additional = restArgs.images.additional.slice(
      0,
      MAX_ADDITIONAL_IMAGES
    );
  }

  const images = restArgs.images ? normalizeImages(restArgs.images) : undefined;

  let validLotId: Id<"lots"> | null = null;
  if (lotId) {
    validLotId = ctx.db.normalizeId("lots", lotId);
    if (!validLotId) {
      throw new ConvexError("Invalid lotId provided");
    }
  }

  if (validLotId) {
    const existing = await ctx.db.get("lots", validLotId);
    if (!existing) {
      throw new ConvexError("Lot not found");
    }
    assertLotOwnership(existing, userId);
    // Only drafts (and not-approved lots, which reopen as drafts) can be
    // edited; a lot waiting for approval must be withdrawn first.
    if (existing.status === "rejected") {
      assertRejectedLotReopenable(existing);
    } else {
      assertLotEditable(existing);
    }

    assertValidLotSpecs(nullsToUndefined(restArgs));
    assertImageAnglesMatchImages(
      restArgs.imageAngles,
      images ?? existing.images
    );
    if (images) {
      assertAdditionalImageCap(images, existing.images);
      await assertUploadedImageRefs(ctx, images, existing.images);
    }
    // Re-attaching the video the lot already has is a no-op, not re-validated.
    if (restArgs.coldStartVideo !== existing.coldStartVideo) {
      await assertValidColdStartVideo(ctx, restArgs.coldStartVideo);
    }
    // New files must be the seller's own uploads; they are bound to this lot.
    await bindSellerUploads(
      ctx,
      userId,
      validLotId,
      { images, coldStartVideo: restArgs.coldStartVideo },
      existing
    );

    // The photo minimum and required angles are enforced on submit.
    const title =
      restArgs.title ??
      (restArgs.make !== undefined || restArgs.model !== undefined
        ? buildLotTitle(
            restArgs.make ?? existing.make,
            restArgs.model ?? existing.model
          )
        : undefined);

    // `durationDays` and `startTime` are legacy scheduling fields the lot no
    // longer owns, so they are dropped from the patch.
    // A `null` spec or video removes it (patching `undefined` unsets a field).
    const patchData: Record<string, unknown> = nullsToUndefined(
      Object.fromEntries(
        (Object.entries(restArgs) as [string, unknown][]).filter(
          ([key, value]) =>
            key !== "images" &&
            key !== "durationDays" &&
            key !== "startTime" &&
            value !== undefined
        )
      )
    );
    if (images !== undefined) {
      patchData.images = images;
    }
    if (title !== undefined) {
      patchData.title = title;
    }
    // Town and province come only from the collection address once the lot
    // has one; separately sent values are ignored so they never diverge.
    const keepsAddress =
      collectionAddress !== null && existing.collectionAddress !== undefined;
    if (address !== undefined || keepsAddress) {
      delete patchData.location;
      delete patchData.province;
    }
    if (address !== undefined) {
      Object.assign(patchData, address);
    } else if (collectionAddress === null) {
      patchData.collectionAddress = undefined;
      // The town and province came from the cleared address: clear them too,
      // so a send never falls back to the Account address with the old town.
      if (existing.collectionAddress !== undefined) {
        patchData.location = "";
        patchData.province = undefined;
      }
    }
    patchData.updatedAt = now;
    // Editing a not-approved lot reopens it as a draft.
    if (existing.status === "rejected") {
      patchData.status = "draft";
    }
    if (restArgs.startingPrice !== undefined) {
      patchData.currentPrice = restArgs.startingPrice;
      patchData.minIncrement =
        restArgs.startingPrice < PRICE_THRESHOLD_FOR_INCREMENT
          ? SMALL_INCREMENT_AMOUNT
          : LARGE_INCREMENT_AMOUNT;
    }

    await ctx.db.patch("lots", validLotId, patchData);
    await syncLotSearchText(ctx, validLotId);
    if (existing.status === "rejected") {
      await adjustLotStatusCounters(ctx, "rejected", "draft");
    }
    await deleteReplacedColdStartVideo(ctx, existing, restArgs.coldStartVideo);
    if (images !== undefined) {
      await deleteRemovedPhotos(ctx, existing, images);
      await syncLotPhotoSizes(ctx, validLotId);
    }

    return validLotId;
  }

  // A new draft may be empty (photos come first, the rest can follow later).
  const newImages = images ?? normalizeImages({});
  const specs = nullsToUndefined(args);
  assertValidLotSpecs(specs);
  assertImageAnglesMatchImages(args.imageAngles, newImages);
  await assertUploadedImageRefs(ctx, newImages);
  await assertValidColdStartVideo(ctx, specs.coldStartVideo);

  // Draft cap: max MAX_DRAFTS_PER_USER drafts per user
  if (await hasReachedDraftCap(ctx, userId)) {
    throw new ConvexError(
      `You have reached the maximum of ${MAX_DRAFTS_PER_USER.toString()} drafts. Please submit or delete an existing draft before creating a new one.`
    );
  }

  const newLotId = await ctx.db.insert("lots", {
    title: args.title ?? buildLotTitle(args.make ?? "", args.model ?? ""),
    ...(args.categoryId && { categoryId: args.categoryId }),
    make: args.make ?? "",
    model: args.model ?? "",
    year: args.year ?? 0,
    operatingHours: args.operatingHours ?? 0,
    location: args.location ?? "",
    ...(args.province && { province: args.province }),
    ...address,
    description: args.description ?? "",
    startingPrice: args.startingPrice ?? 0,
    // 0 is "No reserve"; never default the reserve to the opening bid.
    reservePrice: args.reservePrice ?? 0,
    ...(args.reserveChoice && { reserveChoice: args.reserveChoice }),
    images: newImages,
    ...(args.conditionChecklist && {
      conditionChecklist: args.conditionChecklist,
    }),
    ...pickSpecFields(specs),
    sellerId: userId,
    status: "draft",
    currentPrice: args.startingPrice ?? 0,
    minIncrement:
      (args.startingPrice ?? 0) < PRICE_THRESHOLD_FOR_INCREMENT
        ? SMALL_INCREMENT_AMOUNT
        : LARGE_INCREMENT_AMOUNT,
    createdAt: now,
    updatedAt: now,
  });

  await bindSellerUploads(ctx, userId, newLotId, {
    images: newImages,
    coldStartVideo: specs.coldStartVideo,
  });
  await syncLotPhotoSizes(ctx, newLotId);
  await syncLotSearchText(ctx, newLotId);
  await updateCounter(ctx, "lots", "total", 1);
  await updateCounter(ctx, "lots", "draft", 1);

  return newLotId;
};

/**
 * Save or update a draft lot.
 * Creates new draft if no lotId provided, otherwise updates existing draft.
 * All fields except those required for new draft creation are optional to support partial saves.
 */
export const saveDraft = mutation({
  args: {
    lotId: v.optional(v.string()),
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
    /** Deprecated, ignored: admins set dates via the sale. */
    startTime: v.optional(v.number()),
    /** Where the machine stands; `null` clears it. Encrypted at rest. */
    collectionAddress: v.optional(
      v.union(collectionAddressValidator, v.null())
    ),
    /** "Set a reserve" or "No reserve" (the amount is `reservePrice`). */
    reserveChoice: v.optional(reserveChoiceValidator),
    ...lotSpecEditFields,
  },
  returns: v.id("lots"),
  handler: rateLimited("lot_edit", saveDraftHandler),
});
