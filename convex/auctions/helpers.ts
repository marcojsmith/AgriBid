import { v } from "convex/values";

import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { getBuyerPremiumPct } from "../admin/platformSettings";
import { LOT_BID_PREVIEW_LIMIT } from "../constants";
import { resolveUrlCached } from "../image_cache";
import { getAuthWithProfile } from "../lib/auth";
import { shownMinIncrement } from "../lib/increment";
import {
  isBuyerPercentageFee,
  percentToFraction,
  resolveBuyerPremium,
} from "../lib/buyerPremium";
import { newestValidBids } from "../lib/bidHistory";
import { getBidCount, getWatcherCount } from "../lib/lotCounters";
import { scheduledLotCloseTime } from "../lib/lotClose";
import { getPublicSellerLink } from "../lib/sellerLookup";
import { reserveStateOf } from "../lib/reserve";
import { isReopenableRejectedLot } from "../lots/mutations/helpers";
import { provinceValidator } from "../lib/provinces";
import {
  resolveLotSellerType,
  sellerLabelFor,
  sellerLabelValidator,
} from "../lib/sellerLabel";
import {
  collectImageRefs,
  pickLeadImageRef,
  driveValidator,
  imageAnglesValidator,
  photoAngleValidator,
  PHOTO_ANGLES,
  type PhotoAngle,
} from "../lib/lotSpecs";
import {
  cardPhotoValidator,
  resolveCardPhoto,
  resolveSizedUrl,
} from "../lib/photoViews";
import { orIfEmpty } from "../lib/text";

/**
 * Narrows a string to a photo angle.
 *
 * @param value - The stored angle
 * @returns True when it is a known angle
 */
function isPhotoAngle(value: string): value is PhotoAngle {
  return (PHOTO_ANGLES as readonly string[]).includes(value);
}

export interface RawImages {
  front?: string;
  engine?: string;
  cabin?: string;
  rear?: string;
  additional?: string[];
}

// Shared validator for conditionChecklist
export const ConditionChecklistValidator = v.object({
  engine: v.boolean(),
  hydraulics: v.boolean(),
  tires: v.boolean(),
  serviceHistory: v.boolean(),
  notes: v.optional(v.string()),
});

/**
 * Normalises image references and resolves them to accessible URLs.
 *
 * Accepts either a legacy array of image ids or an object with optional
 * front/engine/cabin/rear/additional fields, applies an optional limit to the
 * `additional` list, and resolves each reference to a public URL.
 *
 * @param storage - Convex storage context
 * @param images - An array of image ids or an object with image fields; non-object inputs are treated as empty.
 * @param options - Optional settings.
 * @param options.limit - If provided, truncates the `additional` images array to this length.
 * @returns An object with resolved URLs for `front`, `engine`, `cabin`, `rear` (each optional) and an `additional` array of resolved URL strings.
 */
export async function resolveImageUrls(
  storage: QueryCtx["storage"],
  images: unknown,
  options: { limit?: number } = {}
) {
  /**
   * Determines whether a value is a non-empty string suitable as an image ID.
   *
   * @param value - The value to check
   * @returns `true` if the value is a non-empty string, `false` otherwise
   */
  function isValidImageId(value: unknown): value is string {
    return typeof value === "string" && value.length > 0;
  }

  // Normalize legacy array format or non-object inputs
  let normalizedImages: RawImages;
  if (Array.isArray(images)) {
    normalizedImages = {
      additional: images.filter(isValidImageId),
    };
  } else if (images && typeof images === "object" && !Array.isArray(images)) {
    const imagesObj = images as Record<string, unknown>;
    const tempRawImages: RawImages = {};

    if (isValidImageId(imagesObj.front)) {
      tempRawImages.front = imagesObj.front;
    }
    if (isValidImageId(imagesObj.engine)) {
      tempRawImages.engine = imagesObj.engine;
    }
    if (isValidImageId(imagesObj.cabin)) {
      tempRawImages.cabin = imagesObj.cabin;
    }
    if (isValidImageId(imagesObj.rear)) {
      tempRawImages.rear = imagesObj.rear;
    }
    if (Array.isArray(imagesObj.additional)) {
      tempRawImages.additional = imagesObj.additional.filter(isValidImageId);
    }
    normalizedImages = tempRawImages;
  } else {
    normalizedImages = { additional: [] };
  }

  // Apply limit to additional images if specified
  if (options.limit !== undefined && normalizedImages.additional) {
    normalizedImages.additional = normalizedImages.additional.slice(
      0,
      options.limit
    );
  }

  const [front, engine, cabin, rear] = await Promise.all([
    resolveUrlCached(storage, normalizedImages.front),
    resolveUrlCached(storage, normalizedImages.engine),
    resolveUrlCached(storage, normalizedImages.cabin),
    resolveUrlCached(storage, normalizedImages.rear),
  ]);

  return {
    front,
    engine,
    cabin,
    rear,
    additional: (
      await Promise.all(
        (normalizedImages.additional ?? []).map((id: string) =>
          resolveUrlCached(storage, id)
        )
      )
    ).filter((url: string | undefined): url is string => !!url),
  };
}

/** One photo of the lot page gallery, with its shot-list angle when known. */
export const LotPhotoValidator = v.object({
  url: v.string(),
  angle: v.optional(photoAngleValidator),
  /** The thumbnail-strip copy, when the photo has one. */
  thumbUrl: v.optional(v.string()),
  /** The gallery display copy, when available. */
  displayUrl: v.optional(v.string()),
});

/**
 * Resolves a lot's photos in gallery order (front, engine, cabin, rear, then
 * the additional photos), each with its angle caption. The angle map is keyed
 * by storage reference, so the angle is looked up before the reference is
 * turned into a URL.
 *
 * @param storage - Convex storage context
 * @param images - The lot's stored images (object form or legacy array)
 * @param angles - Map of image reference to angle
 * @param sizes - The lot's photo copies; pass them to add each thumbnail URL
 * @returns Photos whose URL resolved, in order
 */
export async function resolveLotPhotos(
  storage: QueryCtx["storage"],
  images: unknown,
  angles: Record<string, string> | undefined,
  sizes?: Doc<"lots">["photoSizes"]
) {
  const refs: string[] = [];
  if (Array.isArray(images)) {
    refs.push(...images);
  } else if (images && typeof images === "object") {
    const o = images as RawImages;
    refs.push(o.front ?? "", o.engine ?? "", o.cabin ?? "", o.rear ?? "");
    refs.push(...(o.additional ?? []));
  }
  const valid = refs.filter(
    (r): r is string => typeof r === "string" && r !== ""
  );
  const [urls, thumbs, displays] = await Promise.all([
    Promise.all(valid.map((r) => resolveUrlCached(storage, r))),
    Promise.all(
      valid.map(async (r) =>
        sizes?.[r]
          ? await resolveSizedUrl(storage, { photoSizes: sizes }, r, "thumb")
          : undefined
      )
    ),
    Promise.all(
      valid.map(async (r) =>
        sizes?.[r]
          ? await resolveSizedUrl(storage, { photoSizes: sizes }, r, "large")
          : undefined
      )
    ),
  ]);
  const photos: {
    url: string;
    angle?: PhotoAngle;
    thumbUrl?: string;
    displayUrl?: string;
  }[] = [];
  valid.forEach((ref, i) => {
    const url = urls[i];
    if (!url) return;
    const angle = angles?.[ref];
    const thumbUrl = thumbs[i];
    const displayUrl = displays[i];
    photos.push({
      url,
      ...(angle && isPhotoAngle(angle) && { angle }),
      ...(thumbUrl && thumbUrl !== url && { thumbUrl }),
      ...(displayUrl && displayUrl !== url && { displayUrl }),
    });
  });
  return photos;
}

/**
 * Validator for a compact lot summary suitable for list views.
 *
 * The legacy `startTime`/`endTime` fields are the lot's own (superseded)
 * timestamps kept for backward compatibility. The canonical live window lives
 * on the parent auction and is surfaced as `auctionStartTime`/`auctionEndTime`
 * (plus `auctionStatus`), with `extendedEndTime` carrying any per-lot soft-close
 * extension so the effective end is `extendedEndTime ?? auctionEndTime`.
 * `auctionEndTime` is this lot's scheduled close: the sale's end time, later by
 * its place in a staggered sale (`lib/lotClose`).
 */
export const LotSummaryValidator = v.object({
  _id: v.id("lots"),
  _creationTime: v.number(),
  title: v.string(),
  make: v.string(),
  model: v.string(),
  year: v.number(),
  operatingHours: v.number(),
  location: v.string(),
  categoryId: v.optional(v.id("equipmentCategories")),
  categoryName: v.string(),
  /** Server-computed; the reserve amount itself is never sent to buyers. */
  reserveState: v.union(
    v.literal("none"),
    v.literal("applies"),
    v.literal("met"),
    v.literal("not_met")
  ),
  /** True when the caller is this lot's seller (ids are never sent). */
  isSeller: v.boolean(),
  /** True when the caller is the current leader or final winner (ids are never sent). */
  isWinner: v.boolean(),
  startingPrice: v.number(),
  currentPrice: v.number(),
  minIncrement: v.number(),
  durationDays: v.optional(v.number()),
  status: v.string(),
  /** Seller's decision deadline (ms) while `under_consideration`. */
  considerationDeadline: v.optional(v.number()),
  auctionId: v.optional(v.id("auctions")),
  lotNumber: v.optional(v.number()),
  province: v.optional(provinceValidator),
  auctionStartTime: v.optional(v.number()),
  auctionEndTime: v.optional(v.number()),
  auctionStatus: v.optional(
    v.union(v.literal("draft"), v.literal("published"), v.literal("closed"))
  ),
  extendedEndTime: v.optional(v.number()),
  description: v.optional(v.string()),
  conditionReportUrl: v.optional(v.string()),
  isExtended: v.optional(v.boolean()),
  seedId: v.optional(v.string()),
  images: v.object({
    front: v.optional(v.string()),
    engine: v.optional(v.string()),
    cabin: v.optional(v.string()),
    rear: v.optional(v.string()),
    additional: v.array(v.string()),
  }),
  /**
   * Card copies of the lead photo (front, cabin, engine, rear), for views
   * that ask for them.
   */
  leadImageCard: v.optional(cardPhotoValidator),
  conditionChecklist: v.optional(ConditionChecklistValidator),
});

/**
 * Validator for the lot summary returned on admin-only paths (admin queues):
 * the public summary plus the raw reserve, seller id and winner id. Never use
 * it on a public or seller-facing query (the winner id identifies the buyer).
 */
export const OwnerLotSummaryValidator = v.object({
  ...LotSummaryValidator.fields,
  reservePrice: v.number(),
  sellerId: v.string(),
  winnerId: v.optional(v.union(v.string(), v.null())),
  /** Last seller save ("Saved Mon 23 Nov, 18:05"). */
  updatedAt: v.number(),
  /** Distinct photos on the lot ("2 of 8 photos"). */
  photoCount: v.number(),
  /** Admin's reason when the lot was not approved. */
  rejectionReason: v.optional(v.string()),
  rejectedAt: v.optional(v.number()),
  /** When the seller last sent it for approval; admins pass it back on approve or reject. */
  submittedAt: v.optional(v.number()),
  /**
   * True for a not-approved lot the seller may edit and send again
   * (`isReopenableRejectedLot`); My listings shows "Edit and send again".
   */
  canResubmit: v.boolean(),
});

/**
 * Validator for a bid object, including enriched bidder name. `bidderId` is
 * present only for admins.
 */
export const BidValidator = v.object({
  _id: v.id("bids"),
  _creationTime: v.number(),
  lotId: v.id("lots"),
  bidderId: v.optional(v.string()),
  amount: v.number(),
  timestamp: v.number(),
  status: v.optional(v.union(v.literal("valid"), v.literal("voided"))),
  bidderName: v.string(),
});

/**
 * Create a compact lot summary for list views.
 *
 * Resolves image references into accessible URLs and selects only the necessary
 * fields required for displaying a lot in a list or grid view. Also resolves
 * the parent auction (if assigned) so the effective live window can be rendered
 * without a second round-trip per card.
 *
 * @param ctx - Query context used to resolve image URLs and the parent auction
 * @param lot - Full lot document to convert into a summary
 * @param preloaded - Optional preloaded lookups for batch processing
 * @param preloaded.categories - Map of category id to category document
 * @param preloaded.auctions - Map of auction id to auction document
 * @param preloaded.bidCounts - Bid counts the caller has already read
 * @param preloaded.viewerIds - The caller's ids (profile and auth user id)
 * @param preloaded.cards - Add the lead photo's card copies
 * @returns An object with selected lot fields, the parent auction's window, and an `images` object whose entries are resolved URLs for `front`, `engine`, `cabin`, `rear` and an `additional` array of resolved URLs.
 *   The reserve amount, seller id and winner id are never included: callers get
 *   `reserveState`, `isSeller` and `isWinner` instead.
 */
export async function toLotSummary(
  ctx: QueryCtx,
  lot: Doc<"lots">,
  preloaded?: {
    categories: Map<
      Id<"equipmentCategories">,
      Doc<"equipmentCategories"> | null
    >;
    auctions: Map<Id<"auctions">, Doc<"auctions"> | null>;
    viewerIds: string[];
    /** Bid counts the caller has already read. */
    bidCounts?: ReadonlyMap<Id<"lots">, number>;
    /** Add the lead photo's card copies. */
    cards?: boolean;
  }
) {
  const [category, auction, bidCount, viewerIds] = await Promise.all([
    lot.categoryId
      ? (preloaded?.categories.get(lot.categoryId) ??
        ctx.db.get("equipmentCategories", lot.categoryId))
      : null,
    lot.auctionId
      ? (preloaded?.auctions.get(lot.auctionId) ??
        ctx.db.get("auctions", lot.auctionId))
      : null,
    preloaded?.bidCounts?.get(lot._id) ?? getBidCount(ctx, lot._id),
    preloaded ? preloaded.viewerIds : getViewerIds(ctx),
  ]);

  return {
    _id: lot._id,
    _creationTime: lot._creationTime,
    title: lot.title,
    description: lot.description,
    make: lot.make,
    model: lot.model,
    year: lot.year,
    currentPrice: lot.currentPrice,
    startingPrice: lot.startingPrice,
    minIncrement: shownMinIncrement(lot, auction?.incrementTable),
    durationDays: lot.durationDays,
    status: lot.status,
    considerationDeadline: lot.considerationDeadline,
    auctionId: lot.auctionId,
    lotNumber: lot.lotNumber,
    province: lot.province,
    auctionStartTime: auction?.startTime,
    auctionEndTime: auction ? scheduledLotCloseTime(lot, auction) : undefined,
    auctionStatus: auction?.status,
    extendedEndTime: lot.extendedEndTime,
    reserveState: reserveStateOf(lot, bidCount),
    isSeller: viewerIds.includes(lot.sellerId),
    isWinner: lot.winnerId != null && viewerIds.includes(lot.winnerId),
    operatingHours: lot.operatingHours,
    location: lot.location,
    categoryId: lot.categoryId,
    categoryName: orIfEmpty(category?.name, "Unknown"),
    conditionReportUrl: lot.conditionReportUrl,
    isExtended: lot.isExtended,
    seedId: lot.seedId,
    conditionChecklist: lot.conditionChecklist,
    images: await resolveImageUrls(ctx.storage, lot.images, { limit: 0 }),
    ...(preloaded?.cards && (await leadCardOf(ctx, lot))),
  };
}

/**
 * The `leadImageCard` field of a summary, or nothing when the lead photo has
 * no card copies.
 *
 * @param ctx - Query context
 * @param lot - The lot
 * @returns The field to spread into the summary
 */
async function leadCardOf(ctx: QueryCtx, lot: Doc<"lots">) {
  const leadImageCard = await resolveCardPhoto(
    ctx.storage,
    lot,
    pickLeadImageRef(lot.images)
  );
  return leadImageCard && { leadImageCard };
}

/**
 * Batch-convert lots to summaries with preloaded lookups.
 *
 * Loads all unique category and auction IDs once using `Promise.all`,
 * then converts each lot using the preloaded maps. This avoids N+1 reads
 * when converting a list of lots.
 *
 * @param ctx - Query context
 * @param lots - Array of lot documents to convert
 * @param bidCounts - Bid counts the caller has already read, if any
 * @param options - Optional settings
 * @param options.cards - Add each lead photo's card copies (lot cards, rows)
 * @returns Array of lot summaries in the same order as input
 */
export async function toLotSummaries(
  ctx: QueryCtx,
  lots: Doc<"lots">[],
  bidCounts?: ReadonlyMap<Id<"lots">, number>,
  options: { cards?: boolean } = {}
): Promise<Awaited<ReturnType<typeof toLotSummary>>[]> {
  // Nothing to convert: skip the category, auction and caller lookups.
  if (lots.length === 0) return [];

  const categoryIds = new Set<Id<"equipmentCategories">>();
  const auctionIds = new Set<Id<"auctions">>();

  for (const lot of lots) {
    if (lot.categoryId) categoryIds.add(lot.categoryId);
    if (lot.auctionId) auctionIds.add(lot.auctionId);
  }

  const [categoryDocs, auctionDocs] = await Promise.all([
    Promise.all(
      Array.from(categoryIds, (id) => ctx.db.get("equipmentCategories", id))
    ),
    Promise.all(Array.from(auctionIds, (id) => ctx.db.get("auctions", id))),
  ]);

  const categories = new Map<
    Id<"equipmentCategories">,
    Doc<"equipmentCategories"> | null
  >();
  const auctions = new Map<Id<"auctions">, Doc<"auctions"> | null>();

  const categoryIdArray = Array.from(categoryIds);
  for (let i = 0; i < categoryIdArray.length; i++) {
    categories.set(categoryIdArray[i], categoryDocs[i] ?? null);
  }

  const auctionIdArray = Array.from(auctionIds);
  for (let i = 0; i < auctionIdArray.length; i++) {
    auctions.set(auctionIdArray[i], auctionDocs[i] ?? null);
  }

  const viewerIds = await getViewerIds(ctx);

  return Promise.all(
    lots.map((lot) =>
      toLotSummary(ctx, lot, {
        categories,
        auctions,
        viewerIds,
        bidCounts,
        cards: options.cards,
      })
    )
  );
}

/**
 * Like {@link toLotSummaries} but adds the raw reserve, seller id and winner id.
 * ONLY for admin-only queries (callers must have checked the admin role). The
 * winner id identifies the buyer, so sellers never get it either.
 *
 * @param ctx - Query context
 * @param lots - Lot documents to convert
 * @param options - Summary options
 * @param options.cards - Whether to add card copies
 * @returns Owner-level summaries in the same order as input
 */
export async function toOwnerLotSummaries(
  ctx: QueryCtx,
  lots: Doc<"lots">[],
  options: { cards?: boolean } = {}
) {
  const summaries = await toLotSummaries(ctx, lots, undefined, options);
  return summaries.map((summary, index) => {
    const lot = lots[index];
    return {
      ...summary,
      reservePrice: lot.reservePrice,
      sellerId: lot.sellerId,
      winnerId: lot.winnerId,
      updatedAt: lot.updatedAt ?? lot.createdAt ?? lot._creationTime,
      photoCount: new Set(collectImageRefs(lot.images)).size,
      ...(lot.rejectionReason !== undefined && {
        rejectionReason: lot.rejectionReason,
      }),
      ...(lot.rejectedAt !== undefined && { rejectedAt: lot.rejectedAt }),
      ...(lot.submittedAt !== undefined && { submittedAt: lot.submittedAt }),
      canResubmit: isReopenableRejectedLot(lot),
    };
  });
}

/**
 * The caller's ids (profile user id and auth user id), empty for guests.
 * Lot ids are stored under either, so comparisons check both.
 *
 * @param ctx - Query context
 * @returns The caller's ids
 */
async function getViewerIds(ctx: QueryCtx): Promise<string[]> {
  const viewer = await getAuthWithProfile(ctx);
  return viewer ? [viewer.userId, viewer.authUser._id] : [];
}

/**
 * Validator for a full lot document with resolved URLs.
 */
export const LotDetailValidator = v.object({
  _id: v.id("lots"),
  _creationTime: v.number(),
  title: v.string(),
  make: v.string(),
  model: v.string(),
  year: v.number(),
  operatingHours: v.number(),
  location: v.string(),
  categoryId: v.optional(v.id("equipmentCategories")),
  categoryName: v.string(),
  description: v.optional(v.string()),
  startingPrice: v.number(),
  /** Only for the seller and admins; buyers see `reserveState`. */
  reservePrice: v.optional(v.number()),
  reserveState: v.union(
    v.literal("none"),
    v.literal("applies"),
    v.literal("met"),
    v.literal("not_met")
  ),
  bidCount: v.number(),
  /**
   * Imported lots that are sold or unsold only: the bids their history can
   * list, up to one more than the short list. Their `bidCount` is the source's.
   */
  listedBidCount: v.optional(v.number()),
  /** Buyer's premium for this lot as a fraction (0.12 = 12%). */
  buyerPremiumFraction: v.number(),
  /** Active fixed buyer fees in rand (charged at settlement, before VAT). */
  buyerFixedFees: v.number(),
  isSeller: v.boolean(),
  isWinner: v.boolean(),
  durationDays: v.optional(v.number()),
  conditionChecklist: v.optional(ConditionChecklistValidator),
  status: v.string(),
  /** Seller's decision deadline (ms) while `under_consideration`. */
  considerationDeadline: v.optional(v.number()),
  currentPrice: v.number(),
  minIncrement: v.number(),
  auctionId: v.optional(v.id("auctions")),
  lotNumber: v.optional(v.number()),
  province: v.optional(provinceValidator),
  watcherCount: v.number(),
  auctionStartTime: v.optional(v.number()),
  auctionEndTime: v.optional(v.number()),
  auctionStatus: v.optional(
    v.union(v.literal("draft"), v.literal("published"), v.literal("closed"))
  ),
  extendedEndTime: v.optional(v.number()),
  isExtended: v.optional(v.boolean()),
  seedId: v.optional(v.string()),
  conditionReportUrl: v.optional(v.string()),
  powerKw: v.optional(v.number()),
  drive: v.optional(driveValidator),
  transmission: v.optional(v.string()),
  frontTyrePct: v.optional(v.number()),
  rearTyrePct: v.optional(v.number()),
  serialNumber: v.optional(v.string()),
  imageAngles: v.optional(imageAnglesValidator),
  photos: v.array(LotPhotoValidator),
  coldStartVideoUrl: v.optional(v.string()),
  /** "Dealer" or "Private seller"; says nothing about VAT (ADR 0017). */
  sellerLabel: sellerLabelValidator,
  /** The seller page slug and public name; both absent when there is no page. */
  sellerSlug: v.optional(v.string()),
  sellerPublicName: v.optional(v.string()),
});

/**
 * The buyer fees settlement charges from the active fee rows. `platformFees.value`
 * is already a fraction for percentage rows (settlement does `price * value`),
 * so the premium is the plain sum of the active buyer percentage rows.
 *
 * @param ctx - Query context
 * @returns The percentage-row premium (undefined when no such row is active)
 *   and the sum of the active fixed buyer fees in rand
 */
export async function activeBuyerFees(
  ctx: QueryCtx
): Promise<{ rowsFraction: number | undefined; fixedFees: number }> {
  const fees = await ctx.db
    .query("platformFees")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .collect();
  const percentRows = fees.filter(isBuyerPercentageFee);
  const fixedFees = fees
    .filter(
      (fee) =>
        fee.feeType === "fixed" &&
        (fee.appliesTo === "buyer" || fee.appliesTo === "both")
    )
    .reduce((sum, fee) => sum + fee.value, 0);
  return {
    rowsFraction:
      percentRows.length > 0
        ? percentRows.reduce((sum, fee) => sum + fee.value, 0)
        : undefined,
    fixedFees,
  };
}

/**
 * How many bids a closed imported lot's history can list. Its counter is the
 * source's bid count, but it has one bid row or none, so the page cannot tell
 * from `bidCount` what height to hold.
 *
 * @param ctx - Query context
 * @param lot - The lot
 * @returns The count, up to one more than the short list, or undefined when
 *   `bidCount` already says it
 */
async function listedBidCount(
  ctx: QueryCtx,
  lot: Doc<"lots">
): Promise<number | undefined> {
  if (!lot.seedId || (lot.status !== "sold" && lot.status !== "unsold")) {
    return undefined;
  }
  const rows = await newestValidBids(ctx, lot._id, LOT_BID_PREVIEW_LIMIT);
  return rows.length;
}

/**
 * Create a full lot object with image references resolved to accessible URLs.
 * Seller and winner ids are never returned: the caller gets `isSeller` and
 * `isWinner` booleans, and `reservePrice` only when they are the seller or an
 * admin (everyone else gets `reserveState`). The parent auction's window is
 * included alongside the resolved image URLs.
 *
 * @param ctx - Query context providing storage used to resolve image references
 * @param lot - Lot document to convert
 * @returns The same lot object with resolved images, seller details, and parent auction window.
 */
export async function toLotDetail(ctx: QueryCtx, lot: Doc<"lots">) {
  const [sellerProfile, category, viewer, auction, watcherCount, bidCount] =
    await Promise.all([
      ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", lot.sellerId))
        .unique(),
      lot.categoryId
        ? ctx.db.get("equipmentCategories", lot.categoryId)
        : Promise.resolve(null),
      getAuthWithProfile(ctx),
      lot.auctionId
        ? ctx.db.get("auctions", lot.auctionId)
        : Promise.resolve(null),
      getWatcherCount(ctx, lot._id),
      getBidCount(ctx, lot._id),
    ]);
  // Ids are stored under either the profile user id or the auth user id.
  const viewerIds = viewer ? [viewer.userId, viewer.authUser._id] : [];
  const isSeller = viewerIds.includes(lot.sellerId);
  const isWinner = lot.winnerId != null && viewerIds.includes(lot.winnerId);
  const canSeeReserve = isSeller || viewer?.profile?.role === "admin";
  const premium = await resolveBuyerPremium(ctx, lot);
  const buyerFees = await activeBuyerFees(ctx);
  const buyerPremiumFraction =
    premium.rate ??
    buyerFees.rowsFraction ??
    percentToFraction(await getBuyerPremiumPct(ctx));
  const sellerLink = await getPublicSellerLink(ctx, sellerProfile);
  const coldStartVideoUrl = lot.coldStartVideo
    ? ((await ctx.storage.getUrl(lot.coldStartVideo)) ?? undefined)
    : undefined;

  return {
    _id: lot._id,
    _creationTime: lot._creationTime,
    title: lot.title,
    description: lot.description,
    make: lot.make,
    model: lot.model,
    year: lot.year,
    operatingHours: lot.operatingHours,
    location: lot.location,
    categoryId: lot.categoryId,
    categoryName: orIfEmpty(category?.name, "Unknown"),
    startingPrice: lot.startingPrice,
    reservePrice: canSeeReserve ? lot.reservePrice : undefined,
    reserveState: reserveStateOf(lot, bidCount),
    bidCount,
    listedBidCount: await listedBidCount(ctx, lot),
    buyerPremiumFraction,
    buyerFixedFees: buyerFees.fixedFees,
    isSeller,
    isWinner,
    durationDays: lot.durationDays,
    currentPrice: lot.currentPrice,
    minIncrement: shownMinIncrement(lot, auction?.incrementTable),
    auctionId: lot.auctionId,
    lotNumber: lot.lotNumber,
    province: lot.province,
    watcherCount,
    auctionStartTime: auction?.startTime,
    auctionEndTime: auction ? scheduledLotCloseTime(lot, auction) : undefined,
    auctionStatus: auction?.status,
    extendedEndTime: lot.extendedEndTime,
    status: lot.status,
    considerationDeadline: lot.considerationDeadline,
    isExtended: lot.isExtended,
    seedId: lot.seedId,
    conditionReportUrl: lot.conditionReportUrl,
    conditionChecklist: lot.conditionChecklist,
    powerKw: lot.powerKw,
    drive: lot.drive,
    transmission: lot.transmission,
    frontTyrePct: lot.frontTyrePct,
    rearTyrePct: lot.rearTyrePct,
    serialNumber: lot.serialNumber,
    imageAngles: lot.imageAngles,
    coldStartVideoUrl,
    sellerLabel: sellerLabelFor(resolveLotSellerType(lot, sellerProfile)),
    sellerSlug: sellerLink?.slug,
    sellerPublicName: sellerLink?.publicName,
    photos: await resolveLotPhotos(
      ctx.storage,
      lot.images,
      lot.imageAngles,
      lot.photoSizes
    ),
  };
}
