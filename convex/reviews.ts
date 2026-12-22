import { v, ConvexError } from "convex/values";

import { mutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { getAuthenticatedUserId } from "./lib/auth";
import {
  MAX_REVIEW_COMMENT_LENGTH,
  REVIEW_RATE_LIMIT_WINDOW_MS,
  MAX_REVIEWS_PER_WINDOW,
} from "./constants";
import type { Id } from "./_generated/dataModel";

/** Cooldown after auction settlement before a review can be left (7 days). */
const REVIEW_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Most reviews read to summarise a seller. Past this the count stops at the cap
 * and the average covers the newest reviews only.
 */
export const REVIEW_SUMMARY_CAP = 1000;

/**
 * Fewest reviews a seller needs before any review (or the rating) is shown
 * publicly. Enforced server-side.
 */
export const MIN_PUBLIC_REVIEWS = 3;

/**
 * Whether a seller has enough reviews to show them publicly. Reads at most
 * {@link MIN_PUBLIC_REVIEWS} rows.
 *
 * @param ctx - Convex Query context
 * @param sellerId - The seller user ID
 * @returns True once the seller has at least {@link MIN_PUBLIC_REVIEWS} reviews
 */
export async function hasEnoughReviews(
  ctx: QueryCtx,
  sellerId: string
): Promise<boolean> {
  const rows = await ctx.db
    .query("reviews")
    .withIndex("by_reviewee", (q) => q.eq("revieweeId", sellerId))
    .take(MIN_PUBLIC_REVIEWS);
  return rows.length >= MIN_PUBLIC_REVIEWS;
}

/**
 * Computes the average rating and review count for a seller, reading at most
 * {@link REVIEW_SUMMARY_CAP} of their newest reviews.
 *
 * Plain helper (not a registered function) so it can run inside the same
 * query transaction as other handlers without an extra round trip.
 *
 * @param ctx - Convex Query context
 * @param sellerId - The seller user ID to summarise reviews for
 * @returns The average rating (undefined when unreviewed) and review count
 */
export async function getSellerRatingSummary(
  ctx: QueryCtx,
  sellerId: string
): Promise<{ avgRating: number | undefined; reviewCount: number }> {
  const reviews = await ctx.db
    .query("reviews")
    .withIndex("by_reviewee", (q) => q.eq("revieweeId", sellerId))
    .order("desc")
    .take(REVIEW_SUMMARY_CAP);
  const reviewCount = reviews.length;
  const avgRating =
    reviewCount > 0
      ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviewCount
      : undefined;
  return { avgRating, reviewCount };
}

/**
 * Handler for submitting a review for a completed lot.
 * Only the lot winner may review, and only once per lot, no
 * earlier than 7 days after the lot was settled.
 *
 * @param ctx - Mutation context
 * @param args - Arguments including lotId, rating, and optional comment
 * @param args.lotId - The ID of the lot to review
 * @param args.rating - Integer rating between 1 and 5
 * @param args.comment - Optional review comment
 * @returns Object with success boolean
 */
export const submitReviewHandler = async (
  ctx: MutationCtx,
  args: {
    lotId: Id<"lots">;
    rating: number;
    comment?: string;
  }
) => {
  const userId = await getAuthenticatedUserId(ctx);

  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) {
    throw new ConvexError("Auction not found");
  }

  if (lot.winnerId !== userId) {
    throw new ConvexError("Only the auction winner can leave a review");
  }

  if (lot.status !== "sold") {
    throw new ConvexError("Auction is not completed");
  }

  const settledAt = lot.settledAt;
  if (settledAt !== undefined && Date.now() - settledAt < REVIEW_COOLDOWN_MS) {
    throw new ConvexError(
      "Reviews can be left starting 7 days after the sale completes."
    );
  }

  if (!Number.isInteger(args.rating) || args.rating < 1 || args.rating > 5) {
    throw new ConvexError("Rating must be an integer between 1 and 5");
  }

  if (args.comment !== undefined) {
    const trimmedComment = args.comment.trim();
    if (trimmedComment.length > MAX_REVIEW_COMMENT_LENGTH) {
      throw new ConvexError(
        `Comment is too long. Maximum ${MAX_REVIEW_COMMENT_LENGTH.toString()} characters allowed.`
      );
    }
  }

  // Rate limiting: max MAX_REVIEWS_PER_WINDOW reviews per REVIEW_RATE_LIMIT_WINDOW_MS
  const now = Date.now();
  const windowStart = now - REVIEW_RATE_LIMIT_WINDOW_MS;
  const recentReviews = await ctx.db
    .query("reviews")
    .withIndex("by_reviewer_createdAt", (q) =>
      q.eq("reviewerId", userId).gte("createdAt", windowStart)
    )
    .collect();
  if (recentReviews.length >= MAX_REVIEWS_PER_WINDOW) {
    throw new ConvexError(
      "You're submitting reviews too quickly. Please wait a moment before trying again."
    );
  }

  const existingReview = await ctx.db
    .query("reviews")
    .withIndex("by_lot_reviewer", (q) =>
      q.eq("lotId", args.lotId).eq("reviewerId", userId)
    )
    .unique();

  if (existingReview) {
    throw new ConvexError("You have already reviewed this auction");
  }

  await ctx.db.insert("reviews", {
    lotId: args.lotId,
    reviewerId: userId,
    revieweeId: lot.sellerId,
    rating: args.rating,
    comment: args.comment,
    createdAt: Date.now(),
  });

  return { success: true };
};

/**
 * Submit a review for a completed lot.
 * Only the lot winner can review, once per lot, and only from
 * 7 days after the lot was settled.
 */
export const submitReview = mutation({
  args: {
    lotId: v.id("lots"),
    rating: v.number(),
    comment: v.optional(v.string()),
  },
  returns: v.object({ success: v.boolean() }),
  handler: submitReviewHandler,
});

/**
 * Handler for a seller responding to a review left about them.
 * Only the reviewed seller may respond, once per review, with non-empty text.
 *
 * @param ctx - Mutation context
 * @param args - Arguments including reviewId and response text
 * @param args.reviewId - The ID of the review to respond to
 * @param args.text - The response text (must be non-blank)
 * @returns Object with success boolean
 */
export const respondToReviewHandler = async (
  ctx: MutationCtx,
  args: { reviewId: Id<"reviews">; text: string }
) => {
  const userId = await getAuthenticatedUserId(ctx);

  const review = await ctx.db.get("reviews", args.reviewId);
  if (!review) {
    throw new ConvexError("Review not found");
  }

  if (review.revieweeId !== userId) {
    throw new ConvexError(
      "Only the reviewed seller can respond to this review"
    );
  }

  if (review.response) {
    throw new ConvexError("This review has already been responded to");
  }

  if (args.text.trim().length === 0) {
    throw new ConvexError("Response text cannot be empty");
  }

  const trimmedText = args.text.trim();
  if (trimmedText.length > MAX_REVIEW_COMMENT_LENGTH) {
    throw new ConvexError(
      `Response is too long. Maximum ${MAX_REVIEW_COMMENT_LENGTH.toString()} characters allowed.`
    );
  }

  await ctx.db.patch("reviews", args.reviewId, {
    response: { text: trimmedText, createdAt: Date.now() },
  });

  return { success: true };
};

/**
 * Respond to a review as the reviewed seller.
 * One response per review; responses cannot be edited or removed.
 */
export const respondToReview = mutation({
  args: {
    reviewId: v.id("reviews"),
    text: v.string(),
  },
  returns: v.object({ success: v.boolean() }),
  handler: respondToReviewHandler,
});
