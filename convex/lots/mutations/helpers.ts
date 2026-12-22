import { ConvexError } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { updateCounter } from "../../admin_utils";
import { getMinPhotosPerLot } from "../../admin/platformSettings";
import {
  collectImageRefs,
  PHOTO_ANGLE_LABELS,
  REQUIRED_PHOTO_ANGLES,
} from "../../lib/lotSpecs";
import { bindUploadsToLot, NOT_YOUR_UPLOAD } from "../../lib/uploads";
import {
  MAX_ADDITIONAL_IMAGES,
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
 * Lot statuses a seller may edit. A lot waiting for approval is frozen (the
 * admin reviews exactly what was sent); the seller withdraws it to change it.
 */
export const LOT_EDITABLE_STATUSES = ["draft"] as const;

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
 * Ensures a lot can be edited by its seller (draft only).
 * @param lot - The lot document to check.
 * @throws ConvexError when the lot is no longer editable.
 */
export function assertLotEditable(lot: Doc<"lots">): void {
  if (lot.status === "pending_review") {
    throw new ConvexError(
      "This lot is waiting for approval. Withdraw it to make changes."
    );
  }
  if (!isLotEditableStatus(lot.status)) {
    throw new ConvexError("Only draft lots can be edited");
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

/**
 * What a seller needs before a lot can be sent for approval, in gate order:
 * a verified ID first (owner decision 2026-11-29: drafts may be saved before
 * the ID check, sending needs it), then seller type and VAT status.
 */
export type SellerDetail = "idVerified" | "sellerType" | "vatRegistered";

/** Code of the typed error the wizard turns into the seller-details gate. */
export const SELLER_DETAILS_REQUIRED = "SELLER_DETAILS_REQUIRED";

/**
 * Which seller details are missing on a profile (in gate order).
 * @param profile - The seller's profile, or null when there is none.
 * @returns The missing details (empty when ready).
 */
export function missingSellerDetails(
  profile: Pick<
    Doc<"profiles">,
    "isVerified" | "sellerType" | "vatRegistered"
  > | null
): SellerDetail[] {
  const missing: SellerDetail[] = [];
  if (profile?.isVerified !== true) missing.push("idVerified");
  if (profile?.sellerType === undefined) missing.push("sellerType");
  if (profile?.vatRegistered === undefined) missing.push("vatRegistered");
  return missing;
}

/**
 * Loads the seller's profile and requires a verified ID plus seller type and
 * VAT status set in Account. Throws a typed `ConvexError` the wizard turns
 * into the gate (`missing` lists "idVerified" first when the ID check is
 * outstanding):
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
      message: missing.includes("idVerified")
        ? "Verify your ID before you send a lot."
        : "Add your seller details in Account before you send a lot.",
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

/** Shown when a seller sends a photo that is not one of our uploads. */
export const UPLOADED_PHOTOS_ONLY = "Photos must be uploaded through AgriBid.";

/** Shown when a photo's file has since been deleted, e.g. it expired. */
export const PHOTO_NO_LONGER_AVAILABLE =
  "A photo is no longer available. Upload it again.";

/**
 * Whether an image ref is a stored image from our upload flow (a `_storage`
 * id that exists and is not a non-image file).
 * @param ctx - Query or mutation context.
 * @param ref - The image ref.
 * @returns True for an uploaded image.
 */
async function isUploadedImage(ctx: QueryCtx, ref: string): Promise<boolean> {
  const id = ctx.db.system.normalizeId("_storage", ref);
  if (id === null) return false;
  const file = await ctx.db.system.get("_storage", id);
  if (file === null) return false;
  return (
    file.contentType === undefined || file.contentType.startsWith("image/")
  );
}

/**
 * Ensures every photo a seller sends is one of our uploads. Refs already on
 * the lot (e.g. legacy or imported URLs) are kept as they are.
 * @param ctx - Query or mutation context.
 * @param images - The images the seller sent.
 * @param existing - The lot's current images (refs here are always allowed).
 * @throws ConvexError with {@link UPLOADED_PHOTOS_ONLY}.
 */
export async function assertUploadedImageRefs(
  ctx: QueryCtx,
  images: LotValidationInput["images"] | undefined,
  existing?: LotValidationInput["images"]
): Promise<void> {
  const known = new Set(collectImageRefs(existing));
  for (const ref of new Set(collectImageRefs(images))) {
    if (known.has(ref)) continue;
    if (!(await isUploadedImage(ctx, ref))) {
      const id = ctx.db.system.normalizeId("_storage", ref);
      const gone =
        id !== null && (await ctx.db.system.get("_storage", id)) === null;
      throw new ConvexError(
        gone ? PHOTO_NO_LONGER_AVAILABLE : UPLOADED_PHOTOS_ONLY
      );
    }
  }
}

/**
 * The lot's distinct photo refs that are uploaded images. Only these count
 * towards the photo minimum and the required angles on submit.
 * @param ctx - Query or mutation context.
 * @param images - The lot's images.
 * @returns The uploaded refs.
 */
export async function uploadedImageRefs(
  ctx: QueryCtx,
  images: LotValidationInput["images"] | undefined
): Promise<string[]> {
  const refs = [...new Set(collectImageRefs(images))];
  const uploaded = await Promise.all(
    refs.map(async (ref) => ((await isUploadedImage(ctx, ref)) ? ref : null))
  );
  return uploaded.filter((ref): ref is string => ref !== null);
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

/**
 * On an existing lot, photos are never silently dropped: extra photos may
 * exceed the usual cap only up to the number of photos the lot already has
 * (legacy lots stored more than the slots allow).
 * @param images - The images sent.
 * @param images.additional - The extra (non-slot) photos sent.
 * @param existing - The lot's current images.
 * @throws ConvexError when new extra photos go over the cap.
 */
export function assertAdditionalImageCap(
  images: { additional?: string[] },
  existing: LotValidationInput["images"] | undefined
): void {
  const limit = Math.max(
    MAX_ADDITIONAL_IMAGES,
    new Set(collectImageRefs(existing)).size
  );
  if ((images.additional?.length ?? 0) > limit) {
    throw new ConvexError(
      `Additional images limit exceeded (max ${MAX_ADDITIONAL_IMAGES.toString()})`
    );
  }
}

/**
 * Binds the photos and cold start video a seller saves on a lot to that lot
 * in the upload registry. New files must be the seller's own uploads; files
 * the lot already has are left alone.
 * @param ctx - Mutation context.
 * @param userId - The seller.
 * @param lotId - The lot.
 * @param next - What is being saved (undefined fields are untouched).
 * @param next.images - The photos being saved.
 * @param next.coldStartVideo - The video being saved (`null` removes it).
 * @param existing - The lot's current files, if it already exists.
 * @param existing.images - The lot's current photos.
 * @param existing.coldStartVideo - The lot's current video.
 * @throws ConvexError when a new file isn't the seller's or is on another lot.
 */
export async function bindSellerUploads(
  ctx: MutationCtx,
  userId: string,
  lotId: Id<"lots">,
  next: {
    images?: LotValidationInput["images"];
    coldStartVideo?: Id<"_storage"> | null;
  },
  existing: {
    images?: LotValidationInput["images"];
    coldStartVideo?: Id<"_storage">;
  } = {}
): Promise<void> {
  if (next.images !== undefined) {
    await bindUploadsToLot(ctx, {
      userId,
      lotId,
      refs: collectImageRefs(next.images),
      existingRefs: collectImageRefs(existing.images),
      kind: "lot_photo",
      notOwnedMessage: UPLOADED_PHOTOS_ONLY,
    });
  }
  if (next.coldStartVideo) {
    await bindUploadsToLot(ctx, {
      userId,
      lotId,
      refs: [next.coldStartVideo],
      existingRefs: existing.coldStartVideo ? [existing.coldStartVideo] : [],
      kind: "cold_start_video",
      notOwnedMessage: NOT_YOUR_UPLOAD,
    });
  }
}
