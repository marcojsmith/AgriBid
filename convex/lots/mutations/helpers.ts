import { ConvexError } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { updateCounter } from "../../admin_utils";
import { getMinPhotosPerLot } from "../../admin/platformSettings";
import {
  collectImageRefs,
  PHOTO_ANGLE_LABELS,
  REQUIRED_PHOTO_ANGLES,
} from "../../lib/lotSpecs";
import {
  MAX_AUCTION_TITLE_LENGTH,
  MAX_AUCTION_DESCRIPTION_LENGTH,
} from "../../constants";

/**
 * Shape of the fields required to submit a lot for admin review.
 * Mirrors the legacy `AuctionValidationInput` but applies to a lot.
 */
export interface LotValidationInput {
  title?: string;
  description?: string;
  startingPrice?: number;
  reservePrice?: number;
  images?:
    | string[]
    | {
        front?: string;
        engine?: string;
        cabin?: string;
        rear?: string;
        additional?: string[];
      };
}

/**
 * Lot statuses a seller may still edit before the lot is reviewed/assigned.
 */
export const LOT_EDITABLE_STATUSES = ["draft", "pending_review"] as const;

/**
 * Union type of the lot statuses that permit editing.
 */
export type LotEditableStatus = (typeof LOT_EDITABLE_STATUSES)[number];

/**
 * Type guard for editable lot statuses.
 * @param status - The lot status to check.
 * @returns True when the status is editable.
 */
export function isLotEditableStatus(
  status: string
): status is LotEditableStatus {
  return (LOT_EDITABLE_STATUSES as readonly string[]).includes(status);
}

/**
 * Ensures a lot can be edited (draft or pending_review only).
 * @param lot - The lot document to check.
 * @throws ConvexError when the lot is no longer editable.
 */
export function assertLotEditable(lot: Doc<"lots">): void {
  if (!isLotEditableStatus(lot.status)) {
    throw new ConvexError(
      `Only ${LOT_EDITABLE_STATUSES.join(" or ")} lots can be edited`
    );
  }
}

/**
 * Ensures the caller owns the lot.
 * @param lot - The lot document to check.
 * @param userId - The id of the user to check ownership against.
 * @throws ConvexError when the caller is not the seller.
 */
export function assertLotOwnership(lot: Doc<"lots">, userId: string): void {
  if (lot.sellerId !== userId) {
    throw new ConvexError("You can only modify your own lots");
  }
}

/**
 * Checks whether a string or array exists and is non-empty.
 * @param value - The value to check.
 * @returns True when the value exists and is non-empty.
 */
export function isNonEmpty(value: string | string[] | undefined): boolean {
  if (value === undefined) return false;
  return value.length > 0;
}

/**
 * Validates the listing fields every lot needs before (and while) it waits for
 * approval: a title, an opening bid above zero, an optional reserve that is
 * not below the opening bid (0 means "No reserve"), and at least one photo.
 * The description is optional (the wizard has no description field).
 * @param lot - The lot fields to validate.
 * @throws ConvexError when a required field is missing or invalid.
 */
export function validateLotBeforeSubmit(lot: LotValidationInput): void {
  if (!lot.title || lot.title.trim().length === 0) {
    throw new ConvexError("Title is required before submitting");
  }
  const trimmedTitle = lot.title.trim();
  if (trimmedTitle.length > MAX_AUCTION_TITLE_LENGTH) {
    throw new ConvexError(
      `Title is too long. Maximum ${MAX_AUCTION_TITLE_LENGTH.toString()} characters allowed.`
    );
  }
  if (
    lot.description !== undefined &&
    lot.description.trim().length > MAX_AUCTION_DESCRIPTION_LENGTH
  ) {
    throw new ConvexError(
      `Description is too long. Maximum ${MAX_AUCTION_DESCRIPTION_LENGTH.toString()} characters allowed.`
    );
  }
  if (
    lot.startingPrice === undefined ||
    !Number.isFinite(lot.startingPrice) ||
    lot.startingPrice <= 0
  ) {
    throw new ConvexError("Enter an opening bid above zero.");
  }
  const reserve = lot.reservePrice ?? 0;
  if (!Number.isFinite(reserve) || reserve < 0) {
    throw new ConvexError("The reserve must be zero (no reserve) or more.");
  }
  if (reserve > 0 && reserve < lot.startingPrice) {
    throw new ConvexError("Reserve can't be lower than the opening bid.");
  }

  const hasImages = Array.isArray(lot.images)
    ? lot.images.length > 0
    : Boolean(
        lot.images &&
        (isNonEmpty(lot.images.front) ||
          isNonEmpty(lot.images.engine) ||
          isNonEmpty(lot.images.cabin) ||
          isNonEmpty(lot.images.rear) ||
          isNonEmpty(lot.images.additional))
      );

  if (!hasImages) {
    throw new ConvexError("At least one image is required before submitting");
  }
}

/**
 * Whether a `rejected` lot may be reopened by its seller (edited back to
 * draft or sent again). Only lots an admin turned down in review qualify:
 * `rejectLot` stamps `rejectedAt`, and such a lot was never in a sale or won.
 * Lots set to `rejected` another way (admin status edits on assigned or sold
 * lots) keep their sale, bids and winner and must not re-enter review.
 * @param lot - The lot.
 * @returns True for a reopenable not-approved lot.
 */
export function isReopenableRejectedLot(
  lot: Pick<Doc<"lots">, "status" | "rejectedAt" | "auctionId" | "winnerId">
): boolean {
  return (
    lot.status === "rejected" &&
    lot.rejectedAt !== undefined &&
    lot.auctionId === undefined &&
    (lot.winnerId === undefined || lot.winnerId === null)
  );
}

/**
 * Throws unless a `rejected` lot is reopenable (see
 * {@link isReopenableRejectedLot}). Other statuses pass through.
 * @param lot - The lot.
 * @throws ConvexError for a rejected lot that cannot be sent again.
 */
export function assertRejectedLotReopenable(
  lot: Pick<Doc<"lots">, "status" | "rejectedAt" | "auctionId" | "winnerId">
): void {
  if (lot.status === "rejected" && !isReopenableRejectedLot(lot)) {
    throw new ConvexError(
      "This lot can't be sent again. Contact us if you think this is wrong."
    );
  }
}

/**
 * Lot title built from make and model ("New Holland T6070"); the wizard has no
 * title field.
 * @param make - The make.
 * @param model - The model.
 * @returns The title, or "" when both are empty.
 */
export function buildLotTitle(make: string, model: string): string {
  return `${make.trim()} ${model.trim()}`.trim();
}

/** Earliest model year accepted. */
const MIN_LOT_YEAR = 1900;

/**
 * Validates the machine fields the wizard requires on The machine step:
 * machine type (category), make, model, year (not in the future) and hours.
 * @param lot - The lot's machine fields.
 * @param lot.categoryId - Machine type.
 * @param lot.make - Make.
 * @param lot.model - Model.
 * @param lot.year - Model year (0 on a draft means not set).
 * @param lot.operatingHours - Hours on the meter.
 * @param now - Current time (ms), for the future-year check.
 * @throws ConvexError naming the first field to fix.
 */
export function validateMachineFields(
  lot: {
    categoryId?: string;
    make: string;
    model: string;
    year: number;
    operatingHours: number;
  },
  now: number
): void {
  if (!lot.categoryId) {
    throw new ConvexError("Choose the machine type.");
  }
  if (lot.make.trim().length === 0) {
    throw new ConvexError("Enter the make, for example John Deere.");
  }
  if (lot.model.trim().length === 0) {
    throw new ConvexError("Enter the model.");
  }
  if (!Number.isInteger(lot.year) || lot.year < MIN_LOT_YEAR) {
    throw new ConvexError("Enter the year.");
  }
  if (lot.year > new Date(now).getUTCFullYear()) {
    throw new ConvexError("The year can't be in the future.");
  }
  if (!Number.isFinite(lot.operatingHours) || lot.operatingHours < 0) {
    throw new ConvexError("Enter the hours on the meter.");
  }
}

/**
 * Ensures every required angle (Front ... Tyres) has a photo that is still on
 * the lot.
 * @param images - The lot's images.
 * @param imageAngles - The lot's photo-to-angle map.
 * @throws ConvexError listing the missing angles.
 */
export function assertRequiredPhotoAngles(
  images: LotValidationInput["images"] | undefined,
  imageAngles: Record<string, string> | undefined
): void {
  const refs = new Set(collectImageRefs(images));
  const covered = new Set(
    Object.entries(imageAngles ?? {})
      .filter(([ref]) => refs.has(ref))
      .map(([, angle]) => angle)
  );
  const missing = REQUIRED_PHOTO_ANGLES.filter((angle) => !covered.has(angle));
  if (missing.length > 0) {
    const labelOf = new Map<string, string>(Object.entries(PHOTO_ANGLE_LABELS));
    const labels = missing.map((angle) => labelOf.get(angle) ?? angle);
    throw new ConvexError(`Add the missing photos: ${labels.join(", ")}.`);
  }
}

/** Seller details a lot needs before it can be sent for approval. */
export type SellerDetail = "sellerType" | "vatRegistered";

/** Code of the typed error the wizard turns into the seller-details gate. */
export const SELLER_DETAILS_REQUIRED = "SELLER_DETAILS_REQUIRED";

/**
 * Which seller details are missing on a profile (in gate order).
 * @param profile - The seller's profile, or null when there is none.
 * @returns The missing details (empty when ready).
 */
export function missingSellerDetails(
  profile: Pick<Doc<"profiles">, "sellerType" | "vatRegistered"> | null
): SellerDetail[] {
  const missing: SellerDetail[] = [];
  if (profile?.sellerType === undefined) missing.push("sellerType");
  if (profile?.vatRegistered === undefined) missing.push("vatRegistered");
  return missing;
}

/**
 * Loads the seller's profile and requires seller type and VAT status to be
 * set in Account. Throws a typed `ConvexError` the wizard turns into the gate:
 * `{ code: "SELLER_DETAILS_REQUIRED", message, missing }`.
 * @param ctx - Query or mutation context.
 * @param userId - The seller.
 * @returns The seller's profile.
 * @throws ConvexError with `code: "SELLER_DETAILS_REQUIRED"`.
 */
export async function requireSellerDetails(
  ctx: QueryCtx,
  userId: string
): Promise<Doc<"profiles">> {
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  const missing = missingSellerDetails(profile);
  if (profile === null || missing.length > 0) {
    throw new ConvexError({
      code: SELLER_DETAILS_REQUIRED,
      message: "Add your seller details in Account before you send a lot.",
      missing,
    });
  }
  return profile;
}

/**
 * Counts the photos on a lot (front/engine/cabin/rear slots plus additional
 * images, or the length of a legacy image array).
 * @param images - The lot's images.
 * @returns The number of photos.
 */
export function countLotPhotos(
  images: LotValidationInput["images"] | undefined
): number {
  return new Set(collectImageRefs(images)).size;
}

/**
 * Enforces the platform's minimum photo count. Call only when a lot is
 * submitted for review; drafts and existing lots are not checked.
 * @param ctx - Mutation context.
 * @param images - The lot's images.
 * @throws ConvexError when the lot has fewer photos than required.
 */
export async function assertMinPhotos(
  ctx: MutationCtx,
  images: LotValidationInput["images"] | undefined
): Promise<void> {
  const required = await getMinPhotosPerLot(ctx);
  const count = countLotPhotos(images);
  if (count < required) {
    throw new ConvexError(
      `At least ${required.toString()} photos are required (you have ${count.toString()})`
    );
  }
}

/**
 * Enforces the minimum photo count on an edit of a lot awaiting review.
 * Edits that keep or raise the (distinct) photo count are always allowed, so
 * lots that were already short stay grandfathered and editable; only an edit
 * that LOWERS the count below the minimum is rejected.
 * @param ctx - Mutation context.
 * @param previousImages - The lot's images before the edit.
 * @param nextImages - The lot's images after the edit.
 * @throws ConvexError when the edit lowers the count below the minimum.
 */
export async function assertMinPhotosOnEdit(
  ctx: MutationCtx,
  previousImages: LotValidationInput["images"] | undefined,
  nextImages: LotValidationInput["images"] | undefined
): Promise<void> {
  if (countLotPhotos(nextImages) >= countLotPhotos(previousImages)) return;
  await assertMinPhotos(ctx, nextImages);
}

/**
 * Counter field a lot status maps to. `approved` and `assigned` both count as
 * live/`active`; `unsold` and `rejected` intentionally have no counter field.
 */
export type LotCounterKey = "active" | "pending" | "draft" | "soldCount";

/**
 * Maps a lot status to its corresponding counter field.
 * @param status - The lot status.
 * @returns The counter field name, or undefined when the status is not counted.
 */
export function getLotCounterKey(status: string): LotCounterKey | undefined {
  switch (status) {
    case "draft":
      return "draft";
    case "pending_review":
      return "pending";
    case "approved":
    case "assigned":
      return "active";
    case "sold":
      return "soldCount";
    default:
      return undefined;
  }
}

/**
 * Update the global `lots` counters when a lot changes status. Only writes when
 * the old and new statuses map to different counter fields.
 * @param ctx - The mutation context.
 * @param oldStatus - The previous lot status.
 * @param newStatus - The new lot status.
 */
export async function adjustLotStatusCounters(
  ctx: MutationCtx,
  oldStatus: string,
  newStatus: string
): Promise<void> {
  const oldKey = getLotCounterKey(oldStatus);
  const newKey = getLotCounterKey(newStatus);

  if (oldKey && oldKey !== newKey) {
    await updateCounter(ctx, "lots", oldKey, -1);
  }
  if (newKey && oldKey !== newKey) {
    await updateCounter(ctx, "lots", newKey, 1);
  }
}
