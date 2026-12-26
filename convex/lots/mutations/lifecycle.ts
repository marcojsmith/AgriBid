import { v, ConvexError } from "convex/values";

import { logAudit } from "../../admin_utils";
import { photoAngleValidator, type PhotoAngle } from "../../lib/lotSpecs";
import { mutation } from "../../_generated/server";
import { assignLotToAuctionHandler } from "../../auctions/mutations/assignment";
import { getAuthenticatedUserId, requireAdmin } from "../../lib/auth";
import { decryptPII } from "../../lib/encryption";
import {
  addressFromAccount,
  decryptCollectionAddress,
  encryptCollectionAddress,
  type CollectionAddress,
} from "../../lib/lotAddress";
import { notify, notifyAdmins } from "../../lib/notify";
import { ensureSellerSlug } from "../../lib/sellerSlugs";
import { assertMaySendLots } from "../../lib/suspension";
import { logActivity } from "../../userActivity";
import { MAX_REJECTION_REASON_LENGTH } from "../../constants";
import { RESERVE_AMOUNT_REQUIRED } from "../../lib/reserve";
import {
  adjustLotStatusCounters,
  assertLotOwnership,
  assertRejectedLotReopenable,
  assertMinPhotos,
  assertRequiredPhotoAngles,
  buildLotTitle,
  requireSellerDetails,
  uploadedImageRefs,
  validateLotBeforeSubmit,
  validateMachineFields,
} from "./helpers";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { rateLimited } from "../../lib/rateLimit";
import { syncLotSearchText } from "../../lib/lotSearchText";
import { reconcileBrowseProjection } from "../../browseProjection";

/** Statuses a seller can send for approval from. */
const SUBMITTABLE_STATUSES: readonly Doc<"lots">["status"][] = [
  "draft",
  "rejected",
];

/**
 * Tells the admins that a lot was sent for review. Each submission is its own
 * event, so a resubmitted lot notifies again.
 *
 * @param ctx - Mutation context.
 * @param lot - The lot that was submitted.
 * @param submittedAt - When it was submitted (keys the event).
 */
export async function notifyLotReviewRequested(
  ctx: MutationCtx,
  lot: Pick<Doc<"lots">, "_id" | "title"> & { lotNumber?: number },
  submittedAt: number
): Promise<void> {
  await notifyAdmins(ctx, {
    kind: "lotReviewRequested",
    target: { type: "lotReview", lotId: lot._id },
    snapshot: { lotTitle: lot.title, lotNumber: lot.lotNumber },
    eventKey: `review:${lot._id}:${String(submittedAt)}`,
  });
}

/**
 * Sends one of the caller's lots for approval (`draft | rejected ->
 * pending_review`) after the Sell wizard's server checks. A suspended account
 * is refused first. Then, in gate order:
 *
 * 1. seller type and VAT set in Account (typed `SELLER_DETAILS_REQUIRED` error);
 * 2. machine type, make, model, year (not in the future) and hours;
 * 3. title (built from make and model when blank), opening bid above zero,
 *    reserve 0 ("No reserve") or at least the opening bid, and an amount when
 *    the seller chose "Set a reserve";
 * 4. the admin photo minimum, then the eight required angle photos;
 * 5. a collection address: the lot's own, else (lots saved by the old wizard)
 *    a snapshot of the Account address with the lot's town and province.
 *
 * Town and province are re-copied from the address, and any earlier rejection
 * reason is cleared. Shared by `submitLotForReview` and `createLot`.
 *
 * @param ctx - Mutation context.
 * @param userId - The seller (already checked to own the lot).
 * @param lot - The lot as stored.
 */
export async function sendLotForApproval(
  ctx: MutationCtx,
  userId: string,
  lot: Doc<"lots">
): Promise<void> {
  if (!SUBMITTABLE_STATUSES.includes(lot.status)) {
    throw new ConvexError(
      "Only draft or not-approved lots can be sent for approval"
    );
  }
  assertRejectedLotReopenable(lot);
  await assertMaySendLots(ctx, userId);
  const profile = await requireSellerDetails(ctx, userId);
  const now = Date.now();

  validateMachineFields(lot, now);
  const category = lot.categoryId
    ? await ctx.db.get("equipmentCategories", lot.categoryId)
    : null;
  if (!category?.isActive) {
    throw new ConvexError("Choose the machine type.");
  }
  const title = lot.title.trim() || buildLotTitle(lot.make, lot.model);
  validateLotBeforeSubmit({ ...lot, title });
  // "Set a reserve" with no amount is unfinished, not "No reserve".
  if (lot.reserveChoice === "set" && lot.reservePrice <= 0) {
    throw new ConvexError(RESERVE_AMOUNT_REQUIRED);
  }
  // Only our uploads count (legacy URL refs are kept but never count).
  // Count first ("add 5 more"), then which of the eight angles are missing.
  const photos = await uploadedImageRefs(ctx, lot.images);
  await assertMinPhotos(ctx, photos);
  assertRequiredPhotoAngles(photos, lot.imageAngles);

  let address: CollectionAddress | null = await decryptCollectionAddress(
    lot.collectionAddress
  );
  // An address the lot has but we can't read is never replaced silently.
  if (lot.collectionAddress !== undefined && address === null) {
    console.error("Could not read the collection address of lot", lot._id);
    throw new ConvexError(UNREADABLE_ADDRESS);
  }
  let snapshot: string | undefined;
  if (address === null) {
    address = addressFromAccount(
      await decryptPII(profile.collectionAddress),
      lot.location,
      lot.province
    );
    if (address !== null) {
      snapshot = await encryptCollectionAddress(address);
    }
  }
  if (address === null) {
    throw new ConvexError("Add where the machine stands.");
  }

  await ctx.db.patch("lots", lot._id, {
    status: "pending_review",
    hiddenByFlags: false,
    hiddenByFlagsAt: undefined,
    title,
    location: address.town,
    province: address.province,
    ...(snapshot !== undefined && { collectionAddress: snapshot }),
    rejectionReason: undefined,
    reviewedBy: undefined,
    reviewedAt: undefined,
    reviewDecision: undefined,
    flaggedPhotoAngles: undefined,
    rejectedAt: undefined,
    updatedAt: now,
    submittedAt: Math.max(now, (lot.submittedAt ?? 0) + 1),
  });
  await syncLotSearchText(ctx, lot._id);
  await adjustLotStatusCounters(ctx, lot.status, "pending_review");
  await notifyLotReviewRequested(
    ctx,
    { _id: lot._id, title, lotNumber: lot.lotNumber },
    now
  );

  await logActivity(ctx, {
    userId,
    type: "listing_created",
    description: `Listing created: ${title}`,
    relatedId: lot._id,
  });
  // First submitted lot: give the seller their public page slug.
  await ensureSellerSlug(ctx, userId);
}

/** Shown when a lot's saved collection address can't be decrypted. */
export const UNREADABLE_ADDRESS =
  "We couldn't read where this machine stands. Choose the collection address again, then send it.";

/**
 * Seller submits a draft (or a not-approved) lot for admin review.
 * Transitions `draft | rejected -> pending_review`; see
 * {@link sendLotForApproval} for the checks.
 *
 * @param ctx - Mutation context.
 * @param args - Arguments including the lot id.
 * @param args.lotId - The lot being submitted.
 * @returns `{ success: true }` once the lot is in review.
 */
export const submitLotForReviewHandler = async (
  ctx: MutationCtx,
  args: { lotId: Id<"lots"> }
): Promise<{ success: boolean }> => {
  const userId = await getAuthenticatedUserId(ctx);

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) {
    throw new ConvexError("Lot not found");
  }

  assertLotOwnership(lot, userId);
  await sendLotForApproval(ctx, userId, lot);

  return { success: true };
};

/**
 * Submit a draft lot for admin review.
 */
export const submitLotForReview = mutation({
  args: { lotId: v.id("lots") },
  returns: v.object({ success: v.boolean() }),
  handler: rateLimited("lot_submit", submitLotForReviewHandler),
});

/**
 * Seller withdraws a lot that is waiting for approval: `pending_review ->
 * draft`, keeping its photos and fields. There is no delete from pending.
 *
 * @param ctx - Mutation context.
 * @param args - Arguments including the lot id.
 * @param args.lotId - The lot being withdrawn.
 * @returns `{ success: true }` once the lot is a draft again.
 */
export const withdrawLotHandler = async (
  ctx: MutationCtx,
  args: { lotId: Id<"lots"> }
): Promise<{ success: boolean }> => {
  const userId = await getAuthenticatedUserId(ctx);
  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) {
    throw new ConvexError("Lot not found");
  }
  assertLotOwnership(lot, userId);
  if (lot.status !== "pending_review") {
    throw new ConvexError("Only lots waiting for approval can be withdrawn");
  }

  // A lot hidden by flags comes back as an ordinary draft: dismissing an old
  // flag must never approve what the seller sends next.
  await ctx.db.patch("lots", args.lotId, {
    status: "draft",
    hiddenByFlags: false,
    hiddenByFlagsAt: undefined,
    updatedAt: Date.now(),
  });
  await adjustLotStatusCounters(ctx, "pending_review", "draft");
  await reconcileBrowseProjection(ctx, args.lotId);
  return { success: true };
};

/**
 * Withdraw a lot waiting for approval back to draft (seller only).
 */
export const withdrawLot = mutation({
  args: { lotId: v.id("lots") },
  returns: v.object({ success: v.boolean() }),
  handler: rateLimited("lot_withdraw", withdrawLotHandler),
});

/**
 * Refuses an admin decision on a lot that changed after the admin opened it.
 * A null review token represents an older lot with no submission timestamp.
 * @param lot - The lot as stored.
 * @param shownSubmittedAt - The `submittedAt` the admin's screen showed.
 * @throws ConvexError when the lot was sent again since.
 */
function assertUnchangedSinceShown(
  lot: Doc<"lots">,
  shownSubmittedAt: number | null
): void {
  if ((lot.submittedAt ?? null) !== shownSubmittedAt) {
    throw new ConvexError(
      "This lot changed since you opened it. Reload and review it again."
    );
  }
}

/**
 * Admin approves a lot under review.
 * Transitions `pending_review -> approved` and clears any flag hiding. The lot
 * has no independent time window. An optional assignment to a draft sale
 * shares the approval transaction.
 *
 * @param ctx - Mutation context.
 * @param args - Arguments including the lot id.
 * @param args.lotId - The lot being approved.
 * @param args.submittedAt - The lot's `submittedAt` as the admin saw it.
 * @param args.draftAuctionId - Optional draft sale to assign in the same transaction.
 * @returns `{ success: true }` once approved.
 */
export const approveLotHandler = async (
  ctx: MutationCtx,
  args: {
    lotId: Id<"lots">;
    submittedAt: number | null;
    draftAuctionId?: Id<"auctions">;
  }
): Promise<{ success: boolean }> => {
  const admin = await requireAdmin(ctx);

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) {
    throw new ConvexError("Lot not found");
  }

  if (lot.status !== "pending_review") {
    throw new ConvexError("Only lots in pending_review can be approved");
  }
  assertUnchangedSinceShown(lot, args.submittedAt);

  await ctx.db.patch("lots", args.lotId, {
    status: "approved",
    reviewedBy: admin.userId ?? admin._id,
    reviewedAt: Date.now(),
    reviewDecision: "approved",
    hiddenByFlags: false,
    hiddenByFlagsAt: undefined,
  });
  await adjustLotStatusCounters(ctx, "pending_review", "approved");

  if (args.draftAuctionId !== undefined) {
    await assignLotToAuctionHandler(ctx, {
      lotId: args.lotId,
      auctionId: args.draftAuctionId,
    });
  }

  await logAudit(ctx, {
    action: "LOT_APPROVED",
    targetType: "lot",
    targetId: args.lotId,
    details: JSON.stringify({ draftAuctionId: args.draftAuctionId }),
  });

  return { success: true };
};

/**
 * Approve a lot for assignment to an auction (admin only).
 */
export const approveLot = mutation({
  args: {
    lotId: v.id("lots"),
    submittedAt: v.union(v.number(), v.null()),
    draftAuctionId: v.optional(v.id("auctions")),
  },
  returns: v.object({ success: v.boolean() }),
  handler: approveLotHandler,
});

/**
 * Admin rejects a lot under review ("Not approved").
 * Transitions `pending_review -> rejected`, stores the reason (shown
 * to the seller only) and sends the seller an in-app notice. Legacy
 * `startTime`/`endTime` fields are left untouched; lots no longer own a time
 * window.
 *
 * @param ctx - Mutation context.
 * @param args - Arguments including the lot id.
 * @param args.lotId - The lot being rejected.
 * @param args.reason - Why it was not approved (trimmed, at most 500 characters).
 * @param args.submittedAt - The lot's `submittedAt` as the admin saw it.
 * @param args.flaggedPhotoAngles - Angles selected for the seller to replace.
 * @returns `{ success: true }` once rejected.
 */
export const rejectLotHandler = async (
  ctx: MutationCtx,
  args: {
    lotId: Id<"lots">;
    reason: string;
    submittedAt: number | null;
    flaggedPhotoAngles?: PhotoAngle[];
  }
): Promise<{ success: boolean }> => {
  const admin = await requireAdmin(ctx);

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) {
    throw new ConvexError("Lot not found");
  }

  if (lot.status !== "pending_review") {
    throw new ConvexError("Only lots in pending_review can be rejected");
  }
  assertUnchangedSinceShown(lot, args.submittedAt);

  const reason = args.reason.trim();
  if (reason === "") {
    throw new ConvexError("Enter a reason for the seller.");
  }
  if (reason.length > MAX_REJECTION_REASON_LENGTH) {
    throw new ConvexError(
      `The reason can be at most ${String(MAX_REJECTION_REASON_LENGTH)} characters.`
    );
  }

  const flaggedPhotoAngles = [...new Set(args.flaggedPhotoAngles)];
  const lotPhotoAngles = new Set(Object.values(lot.imageAngles ?? {}));
  if (flaggedPhotoAngles.some((angle) => !lotPhotoAngles.has(angle))) {
    throw new ConvexError("A flagged photo angle is no longer on this lot.");
  }

  const reviewedAt = Date.now();
  await ctx.db.patch("lots", args.lotId, {
    status: "rejected",
    reviewedBy: admin.userId ?? admin._id,
    reviewedAt,
    reviewDecision: "returned",
    flaggedPhotoAngles,
    hiddenByFlags: false,
    hiddenByFlagsAt: undefined,
    rejectionReason: reason,
    rejectedAt: reviewedAt,
  });
  await adjustLotStatusCounters(ctx, "pending_review", "rejected");
  await logAudit(ctx, {
    action: "LOT_RETURNED",
    targetType: "lot",
    targetId: args.lotId,
    details: JSON.stringify({ reason, flaggedPhotoAngles }),
  });

  await notify(ctx, {
    recipientId: lot.sellerId,
    kind: "lotReturned",
    target: { type: "lot", lotId: lot._id },
    snapshot: { lotTitle: lot.title, lotNumber: lot.lotNumber, reason },
    eventKey: `returned:${lot._id}:${String(reviewedAt)}`,
  });

  return { success: true };
};

/**
 * Return a lot during review (admin only), with a required reason.
 */
export const rejectLot = mutation({
  args: {
    lotId: v.id("lots"),
    reason: v.string(),
    flaggedPhotoAngles: v.optional(v.array(photoAngleValidator)),
    submittedAt: v.union(v.number(), v.null()),
  },
  returns: v.object({ success: v.boolean() }),
  handler: rejectLotHandler,
});
