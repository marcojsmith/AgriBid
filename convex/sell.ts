/**
 * Sell (listing wizard) read API for S2. Writes reuse the lot mutations:
 * `auctions.mutations.create.saveDraft` (save as you go),
 * `lots.mutations.lifecycle.submitLotForReview` (Send for approval) and
 * `lots.mutations.lifecycle.withdrawLot` (Withdraw).
 *
 * Every query here except `getSellSettings` reads only the caller's own data.
 * Collection addresses are decrypted for their owner only.
 */

import { v } from "convex/values";

import { query, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import {
  getLotApprovalBusinessDays,
  getMinPhotosPerLot,
  getSellerCommissionPct,
} from "./admin/platformSettings";
import { getVatRateHandler } from "./admin/settings";
import { resolveUrlCached } from "./image_cache";
import { getAuthUser, getAuthenticatedUserId, resolveUserId } from "./lib/auth";
import { decryptPII } from "./lib/encryption";
import {
  addressKey,
  collectionAddressValidator,
  decryptCollectionAddress,
  formatCollectionAddress,
} from "./lib/lotAddress";
import {
  collectImageRefs,
  driveValidator,
  imageAnglesValidator,
  photoAngleValidator,
  PHOTO_ANGLES,
  REQUIRED_PHOTO_ANGLES,
  sellerTypeValidator,
  type PhotoAngle,
} from "./lib/lotSpecs";
import { provinceValidator } from "./lib/provinces";
import { publicNameForProfile } from "./lib/sellerSlugs";
import { reserveChoiceValidator } from "./lib/reserve";
import {
  isReopenableRejectedLot,
  missingSellerDetails,
  uploadedImageRefs,
} from "./lots/mutations/helpers";

/** How many of the seller's most recent lots the address list reads. */
const ADDRESS_LOT_SCAN_LIMIT = 200;

/**
 * Public: the numbers the wizard shows (payout estimate, approval time, shot
 * list). Nothing private.
 */
export const getSellSettings = query({
  args: {},
  returns: v.object({
    /** Seller commission percent (8 = 8%), plus VAT on it. */
    commissionPct: v.number(),
    /** VAT percent (15 = 15%). */
    vatRatePct: v.number(),
    /** "We check it within N business days". */
    approvalBusinessDays: v.number(),
    /** Admin photo minimum (submit also needs every required angle). */
    minPhotosPerLot: v.number(),
    /** The eight required shots, in wizard order. */
    requiredPhotoAngles: v.array(photoAngleValidator),
  }),
  handler: async (ctx) => {
    const [commissionPct, { vatRatePct }, approvalBusinessDays, minPhotos] =
      await Promise.all([
        getSellerCommissionPct(ctx),
        getVatRateHandler(ctx),
        getLotApprovalBusinessDays(ctx),
        getMinPhotosPerLot(ctx),
      ]);
    return {
      commissionPct,
      vatRatePct,
      approvalBusinessDays,
      minPhotosPerLot: minPhotos,
      requiredPhotoAngles: [...REQUIRED_PHOTO_ANGLES],
    };
  },
});

/**
 * The caller's id, or null for guests.
 *
 * @param ctx - Query context
 * @returns The user id or null
 */
async function optionalUserId(ctx: QueryCtx): Promise<string | null> {
  const authUser = await getAuthUser(ctx);
  return authUser ? resolveUserId(authUser) : null;
}

/**
 * The caller's profile.
 *
 * @param ctx - Query context
 * @param userId - The caller
 * @returns The profile or null
 */
async function loadProfile(
  ctx: QueryCtx,
  userId: string
): Promise<Doc<"profiles"> | null> {
  return await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
}

/**
 * Signed-in seller: what the seller-details gate needs, and the "Selling as"
 * block. Null for guests.
 */
export const getMySellerReadiness = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      /** True when a lot can be sent for approval (ID verified, type and VAT set). */
      ready: v.boolean(),
      /** In gate order: "idVerified" first, then "sellerType", "vatRegistered". */
      missing: v.array(
        v.union(
          v.literal("idVerified"),
          v.literal("sellerType"),
          v.literal("vatRegistered")
        )
      ),
      idVerified: v.boolean(),
      sellerType: v.union(sellerTypeValidator, v.null()),
      vatRegistered: v.union(v.boolean(), v.null()),
      /** Public seller name (business name, else first name + initial). */
      sellingAs: v.union(v.string(), v.null()),
    })
  ),
  handler: async (ctx) => {
    const userId = await optionalUserId(ctx);
    if (!userId) return null;
    const profile = await loadProfile(ctx, userId);
    const missing = missingSellerDetails(profile);
    return {
      ready: missing.length === 0,
      missing,
      idVerified: profile?.isVerified === true,
      sellerType: profile?.sellerType ?? null,
      vatRegistered: profile?.vatRegistered ?? null,
      sellingAs: profile ? await publicNameForProfile(profile) : null,
    };
  },
});

/** One entry of the "Stands at" picker. */
const KnownAddressValidator = v.object({
  /** "lot": used on one of the caller's lots; "account": the Account address. */
  source: v.union(v.literal("lot"), v.literal("account")),
  /** The most recent lot that used it (null for the Account address). */
  lotId: v.union(v.id("lots"), v.null()),
  line: v.string(),
  /** Null for the Account address (free text): ask for town and province. */
  town: v.union(v.string(), v.null()),
  postalCode: v.union(v.string(), v.null()),
  province: v.union(provinceValidator, v.null()),
  /** Display text. */
  formatted: v.string(),
  /** When a lot with this address was last saved (null for Account). */
  lastUsedAt: v.union(v.number(), v.null()),
});

/**
 * When a lot was last saved by its seller.
 *
 * @param lot - The lot
 * @returns Time in ms
 */
function lastSavedAt(lot: Doc<"lots">): number {
  return lot.updatedAt ?? lot.createdAt ?? lot._creationTime;
}

/**
 * Signed-in seller: addresses they have used before, for the "Stands at"
 * picker. Distinct addresses from their own lots (newest first, case and
 * spacing ignored), then the Account collection address if it is not already
 * listed. Owner only; throws when signed out.
 */
export const getMyCollectionAddresses = query({
  args: {},
  returns: v.array(KnownAddressValidator),
  handler: async (ctx) => {
    const userId = await getAuthenticatedUserId(ctx);
    const lots = await ctx.db
      .query("lots")
      .withIndex("by_seller", (q) => q.eq("sellerId", userId))
      .order("desc")
      .take(ADDRESS_LOT_SCAN_LIMIT);
    const withAddress = lots
      .filter((lot) => lot.collectionAddress !== undefined)
      .sort((a, b) => lastSavedAt(b) - lastSavedAt(a));

    const seen = new Set<string>();
    const result: (typeof KnownAddressValidator.type)[] = [];
    for (const lot of withAddress) {
      const address = await decryptCollectionAddress(lot.collectionAddress);
      if (address === null) continue;
      const formatted = formatCollectionAddress(address);
      const key = addressKey(formatted);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        source: "lot",
        lotId: lot._id,
        line: address.line,
        town: address.town,
        postalCode: address.postalCode ?? null,
        province: address.province,
        formatted,
        lastUsedAt: lastSavedAt(lot),
      });
    }

    const profile = await loadProfile(ctx, userId);
    const account = (await decryptPII(profile?.collectionAddress))?.trim();
    if (account && !seen.has(addressKey(account))) {
      result.push({
        source: "account",
        lotId: null,
        line: account,
        town: null,
        postalCode: null,
        province: null,
        formatted: account,
        lastUsedAt: null,
      });
    }
    return result;
  },
});

/** Validator for the draft the wizard resumes. */
const SellDraftValidator = v.object({
  lotId: v.id("lots"),
  status: v.union(v.literal("draft"), v.literal("rejected")),
  /** Built from make and model; "" until they are set. */
  title: v.string(),
  categoryId: v.union(v.id("equipmentCategories"), v.null()),
  make: v.string(),
  model: v.string(),
  /** 0 = not set yet. */
  year: v.number(),
  /** 0 = not set yet (or a new machine). */
  operatingHours: v.number(),
  /** Town (public), from the collection address. */
  location: v.string(),
  province: v.union(provinceValidator, v.null()),
  /** Opening bid; 0 = not set yet. */
  startingPrice: v.number(),
  /** 0 = no reserve (or "Set a reserve" with no amount yet: see reserveChoice). */
  reservePrice: v.number(),
  /** The seller's reserve choice; null on lots saved before it existed. */
  reserveChoice: v.union(reserveChoiceValidator, v.null()),
  conditionChecklist: v.union(
    v.object({
      engine: v.boolean(),
      hydraulics: v.boolean(),
      tires: v.boolean(),
      serviceHistory: v.boolean(),
      notes: v.optional(v.string()),
    }),
    v.null()
  ),
  powerKw: v.union(v.number(), v.null()),
  drive: v.union(driveValidator, v.null()),
  transmission: v.union(v.string(), v.null()),
  frontTyrePct: v.union(v.number(), v.null()),
  rearTyrePct: v.union(v.number(), v.null()),
  serialNumber: v.union(v.string(), v.null()),
  coldStartVideo: v.union(v.id("_storage"), v.null()),
  coldStartVideoUrl: v.union(v.string(), v.null()),
  /** Raw image refs, to send back unchanged in `saveDraft`. */
  images: v.object({
    front: v.optional(v.string()),
    engine: v.optional(v.string()),
    cabin: v.optional(v.string()),
    rear: v.optional(v.string()),
    additional: v.array(v.string()),
  }),
  imageAngles: imageAnglesValidator,
  /** One entry per distinct photo, with its URL and angle. */
  photos: v.array(
    v.object({
      ref: v.string(),
      url: v.union(v.string(), v.null()),
      angle: v.union(photoAngleValidator, v.null()),
      /**
       * True for our uploads. Only these count on submit; a legacy URL-only
       * photo must be uploaded again.
       */
      uploaded: v.boolean(),
    })
  ),
  photoCount: v.number(),
  /** Decrypted; owner only. Null when the lot has none yet. */
  collectionAddress: v.union(collectionAddressValidator, v.null()),
  flaggedPhotoAngles: v.optional(v.array(photoAngleValidator)),
  rejectionReason: v.union(v.string(), v.null()),
  rejectedAt: v.union(v.number(), v.null()),
  /** "Draft saved <time>". */
  updatedAt: v.number(),
});

/**
 * Narrows a stored angle string to a known angle.
 *
 * @param value - Stored angle
 * @returns True when known
 */
function isPhotoAngle(value: string | undefined): value is PhotoAngle {
  return (PHOTO_ANGLES as readonly string[]).includes(value ?? "");
}

/**
 * Spreads a legacy image array over the named slots first, then `additional`,
 * so re-saving a legacy draft keeps every photo (none is truncated).
 *
 * @param refs - The legacy image refs
 * @returns The image object
 */
function legacyArrayToSlots(
  refs: string[]
): typeof SellDraftValidator.type.images {
  const unique = [...new Set(refs.filter((ref) => ref.length > 0))];
  const slot = (index: number): string | undefined =>
    unique.slice(index, index + 1).shift();
  const [front, engine, cabin, rear] = [slot(0), slot(1), slot(2), slot(3)];
  const additional = unique.slice(4);
  return {
    ...(front !== undefined && { front }),
    ...(engine !== undefined && { engine }),
    ...(cabin !== undefined && { cabin }),
    ...(rear !== undefined && { rear }),
    additional,
  };
}

/**
 * Builds the wizard's view of a draft.
 *
 * @param ctx - Query context
 * @param lot - The caller's lot
 * @param status - Its (resumable) status
 * @returns The draft
 */
async function toSellDraft(
  ctx: QueryCtx,
  lot: Doc<"lots">,
  status: "draft" | "rejected"
): Promise<typeof SellDraftValidator.type> {
  const images = Array.isArray(lot.images)
    ? legacyArrayToSlots(lot.images)
    : { ...lot.images, additional: lot.images.additional ?? [] };
  const angles = lot.imageAngles ?? {};
  const angleOf = new Map<string, string>(Object.entries(angles));
  const refs = [...new Set(collectImageRefs(images))];
  const uploaded = new Set(await uploadedImageRefs(ctx, images));
  const photos = await Promise.all(
    refs.map(async (ref) => {
      const angle = angleOf.get(ref);
      return {
        ref,
        url: (await resolveUrlCached(ctx.storage, ref)) ?? null,
        angle: isPhotoAngle(angle) ? angle : null,
        uploaded: uploaded.has(ref),
      };
    })
  );
  const coldStartVideoUrl = lot.coldStartVideo
    ? await ctx.storage.getUrl(lot.coldStartVideo)
    : null;

  return {
    lotId: lot._id,
    status,
    title: lot.title,
    categoryId: lot.categoryId ?? null,
    make: lot.make,
    model: lot.model,
    year: lot.year,
    operatingHours: lot.operatingHours,
    location: lot.location,
    province: lot.province ?? null,
    startingPrice: lot.startingPrice,
    reservePrice: lot.reservePrice,
    reserveChoice: lot.reserveChoice ?? null,
    conditionChecklist: lot.conditionChecklist ?? null,
    powerKw: lot.powerKw ?? null,
    drive: lot.drive ?? null,
    transmission: lot.transmission ?? null,
    frontTyrePct: lot.frontTyrePct ?? null,
    rearTyrePct: lot.rearTyrePct ?? null,
    serialNumber: lot.serialNumber ?? null,
    coldStartVideo: lot.coldStartVideo ?? null,
    coldStartVideoUrl,
    images,
    imageAngles: angles,
    photos,
    photoCount: refs.length,
    collectionAddress: await decryptCollectionAddress(lot.collectionAddress),
    flaggedPhotoAngles: lot.flaggedPhotoAngles,
    rejectionReason: lot.rejectionReason ?? null,
    rejectedAt: lot.rejectedAt ?? null,
    updatedAt: lastSavedAt(lot),
  };
}

/**
 * Signed-in seller: the draft to resume. With `lotId`, that lot if the caller
 * owns it and it is a draft or not approved; without, the caller's most
 * recently saved draft. Null for guests, other people's lots and lots that
 * are no longer editable here (withdraw a pending lot first).
 */
export const getMyDraft = query({
  args: { lotId: v.optional(v.id("lots")) },
  returns: v.union(v.null(), SellDraftValidator),
  handler: async (ctx, args) => {
    const userId = await optionalUserId(ctx);
    if (!userId) return null;

    let lot: Doc<"lots"> | null;
    if (args.lotId !== undefined) {
      lot = await ctx.db.get("lots", args.lotId);
      if (lot?.sellerId !== userId) return null;
    } else {
      // The most recently saved draft. Drafts from before `updatedAt` sort
      // first, so they are picked only when no draft has been saved since.
      lot = await ctx.db
        .query("lots")
        .withIndex("by_sellerId_and_status_and_updatedAt", (q) =>
          q.eq("sellerId", userId).eq("status", "draft")
        )
        .order("desc")
        .first();
    }
    if (lot === null) return null;
    // The wizard opens a draft, or a not-approved lot the seller may fix.
    const status = lot.status;
    if (status !== "draft" && status !== "rejected") return null;
    if (status === "rejected" && !isReopenableRejectedLot(lot)) return null;
    return await toSellDraft(ctx, lot, status);
  },
});

/** The draft the wizard resumes (`getMyDraft`). */
export type SellDraft = typeof SellDraftValidator.type;
/** One "Stands at" picker entry (`getMyCollectionAddresses`). */
export type KnownAddress = typeof KnownAddressValidator.type;
