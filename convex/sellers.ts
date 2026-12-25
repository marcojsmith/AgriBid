/**
 * Public seller page queries, addressed by the seller's name slug.
 *
 * Everything here is readable by anyone, so nothing returns a user id, email,
 * phone, KYC or verification data, or bid activity. The Clerk id never appears
 * in a URL: pages use `profiles.slug`, and an old slug redirects to the current
 * one after a rename.
 */

import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";

import { query, type QueryCtx } from "./_generated/server";
import { areSellerSoldLotsShown } from "./admin/platformSettings";
import { countUpTo } from "./admin_utils";
import { LotSummaryValidator, toLotSummaries } from "./auctions/helpers";
import { publicCatalogueSaleTitle } from "./lib/catalogueSaleCopy";
import { resolveSizedUrl } from "./lib/photoViews";
import {
  getSellerRatingSummary,
  hasEnoughReviews,
  MIN_PUBLIC_REVIEWS,
} from "./reviews";
import { provinceValidator, type Province } from "./lib/provinces";
import { sellerLabelFor, sellerLabelValidator } from "./lib/sellerLabel";
import { firstWordOf } from "./lib/sellerSlug";
import {
  currentLots,
  resolvePublicSeller,
  resolveSlug,
  recentPublicLots,
  unhiddenSellerLots,
} from "./lib/sellerLookup";
import { getViewer } from "./lib/viewer";
import type { Doc } from "./_generated/dataModel";

/**
 * Sold count shown on the page stops here ("1000+"). Counting reads at most
 * this many lots plus one, so a big seller can't hit the read limit.
 */
export const SOLD_COUNT_CAP = 1000;
/** Most recent public lots read to find a seller's province. */
const PROVINCE_SAMPLE = 20;
/** Sold lots listed on the page. */
const SOLD_LIST_CAP = 50;

/**
 * A trimmed string, or null when it is missing or blank.
 *
 * @param value - Text that may be missing or blank
 * @returns The trimmed text, or null
 */
function nonEmpty(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed;
}

/**
 * How many sold lots the page can show (lots hidden by reports are left out),
 * reading at most {@link SOLD_COUNT_CAP} plus one.
 *
 * @param ctx - Query context
 * @param sellerId - The seller's user id
 * @returns The count (at most the cap) and whether it was capped
 */
async function countSold(ctx: QueryCtx, sellerId: string) {
  return await countUpTo(
    ctx.db
      .query("lots")
      // Unset and false both sort before true.
      .withIndex("by_sellerId_and_status_and_hiddenByFlags", (q) =>
        q
          .eq("sellerId", sellerId)
          .eq("status", "sold")
          .lt("hiddenByFlags", true)
      ),
    SOLD_COUNT_CAP
  );
}

/**
 * The sold count the page may show: nothing is counted while an admin has
 * switched sold lots off.
 *
 * @param ctx - Query context
 * @param sellerId - The seller's user id
 * @param shown - Whether seller pages show sold lots
 * @returns The count (at most the cap) and whether it was capped
 */
async function shownSoldCount(ctx: QueryCtx, sellerId: string, shown: boolean) {
  return shown ? await countSold(ctx, sellerId) : { count: 0, capped: false };
}

/**
 * The province all the lots share, or null when they differ, when any lot has
 * none, or when there are no lots. A seller who sells in several provinces has
 * no single province, so none is shown.
 *
 * @param lots - Lots to compare
 * @returns The shared province key, or null
 */
function sharedProvince(lots: Doc<"lots">[]): Province | null {
  const province = lots.find(() => true)?.province;
  if (!province) return null;
  return lots.every((lot) => lot.province === province) ? province : null;
}

const sellerPageValidator = v.union(
  v.object({ kind: v.literal("not_found") }),
  v.object({ kind: v.literal("redirect"), slug: v.string() }),
  v.object({
    kind: v.literal("ok"),
    seller: v.object({
      publicName: v.string(),
      slug: v.string(),
      location: v.union(v.string(), v.null()),
      province: v.union(provinceValidator, v.null()),
      /** "Dealer" or "Private seller"; says nothing about VAT (ADR 0017). */
      sellerLabel: sellerLabelValidator,
      /** Lots sold, at most {@link SOLD_COUNT_CAP}; 0 when sold lots are off. */
      soldCount: v.number(),
      /** True when more than {@link SOLD_COUNT_CAP} have sold ("1000+"). */
      soldCountCapped: v.boolean(),
      memberSince: v.number(),
      bio: v.union(v.string(), v.null()),
      isOwn: v.boolean(),
      reviews: v.union(
        v.object({ avgRating: v.number(), count: v.number() }),
        v.null()
      ),
    }),
  })
);

/**
 * Public seller page header data for a slug.
 *
 * - `redirect` when the slug is an old one (follow `slug`);
 * - `not_found` when nothing is behind the slug or the seller has no public
 *   lots (in a sale or sold);
 * - `ok` with the public header otherwise. The About text is the approved text
 *   only, and reviews appear only once there are {@link MIN_PUBLIC_REVIEWS}.
 */
export const getSellerPage = query({
  args: { slug: v.string() },
  returns: sellerPageValidator,
  handler: async (ctx, args) => {
    const resolved = await resolvePublicSeller(ctx, args.slug, PROVINCE_SAMPLE);
    if (!resolved) return { kind: "not_found" as const };
    const { profile, redirected, publicLots } = resolved;
    const slug = profile.slug;
    if (!slug) return { kind: "not_found" as const };
    if (redirected) return { kind: "redirect" as const, slug };

    const showSold = await areSellerSoldLotsShown(ctx);
    const [sold, rating, viewer] = await Promise.all([
      shownSoldCount(ctx, profile.userId, showSold),
      getSellerRatingSummary(ctx, profile.userId),
      getViewer(ctx),
    ]);

    return {
      kind: "ok" as const,
      seller: {
        publicName: profile.publicName ?? slug,
        slug,
        location: nonEmpty(profile.location),
        province: sharedProvince(publicLots),
        sellerLabel: sellerLabelFor(profile.sellerType),
        soldCount: sold.count,
        soldCountCapped: sold.capped,
        memberSince: profile.createdAt,
        bio: nonEmpty(profile.bio),
        isOwn: viewer.userId !== null && viewer.userId === profile.userId,
        reviews:
          rating.avgRating !== undefined &&
          rating.reviewCount >= MIN_PUBLIC_REVIEWS
            ? { avgRating: rating.avgRating, count: rating.reviewCount }
            : null,
      },
    };
  },
});

/**
 * The lots on a seller's page: the current sale and the sold history. A slug
 * that has been renamed behaves like the current one. A slug with nothing
 * behind it returns empty lists. With sold lots switched off the history is
 * empty and its total 0, for every viewer including the seller.
 */
export const getSellerPageLots = query({
  args: { slug: v.string() },
  returns: v.object({
    current: v.array(LotSummaryValidator),
    currentSales: v.array(
      v.object({
        auctionId: v.id("auctions"),
        title: v.string(),
        /** Effective end (extended by late bids), soonest sale first. */
        endTime: v.number(),
        /** The seller's lots in this sale; exact unless `capped`. */
        lotCount: v.number(),
        /** True when lots were left out, so `lotCount` may be low. */
        capped: v.boolean(),
      })
    ),
    sold: v.array(
      v.object({
        lotId: v.id("lots"),
        title: v.string(),
        image: v.union(v.string(), v.null()),
        soldPrice: v.number(),
        soldAt: v.union(v.number(), v.null()),
      })
    ),
    /** Lots sold, at most {@link SOLD_COUNT_CAP}. */
    soldTotal: v.number(),
    /** True when more than {@link SOLD_COUNT_CAP} have sold. */
    soldTotalCapped: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const resolved = await resolveSlug(ctx, args.slug);
    if (!resolved) {
      return {
        current: [],
        currentSales: [],
        sold: [],
        soldTotal: 0,
        soldTotalCapped: false,
      };
    }
    const sellerId = resolved.profile.userId;

    const showSold = await areSellerSoldLotsShown(ctx);
    const [{ lots, sales }, soldLots, soldCount] = await Promise.all([
      currentLots(ctx, sellerId),
      showSold
        ? unhiddenSellerLots(ctx, sellerId, "sold", "desc", SOLD_LIST_CAP)
        : [],
      shownSoldCount(ctx, sellerId, showSold),
    ]);

    const current = await toLotSummaries(ctx, lots, undefined, {
      cards: true,
    });

    const sold = await Promise.all(
      soldLots
        // Newest sale first; lots with no recorded sale date go last.
        .sort(
          (a, b) =>
            (b.settledAt ?? Number.NEGATIVE_INFINITY) -
              (a.settledAt ?? Number.NEGATIVE_INFINITY) ||
            b._creationTime - a._creationTime
        )
        .map(async (lot) => {
          const image = await resolveSizedUrl(
            ctx.storage,
            lot,
            Array.isArray(lot.images) ? undefined : lot.images.front,
            "small"
          );
          return {
            lotId: lot._id,
            title: lot.title,
            image: image ?? null,
            soldPrice: lot.currentPrice,
            soldAt: lot.settledAt ?? null,
          };
        })
    );

    return {
      current,
      currentSales: sales.map((sale) => ({
        auctionId: sale.auction._id,
        title: publicCatalogueSaleTitle(sale.auction),
        endTime: sale.endTime,
        lotCount: sale.lotCount,
        capped: sale.capped,
      })),
      sold,
      soldTotal: soldCount.count,
      soldTotalCapped: soldCount.capped,
    };
  },
});

/**
 * Reviews for a seller's page, newest first. Empty until the seller has
 * {@link MIN_PUBLIC_REVIEWS} reviews. Reviewers appear by first name only.
 */
export const getSellerPageReviews = query({
  args: { slug: v.string(), paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(
      v.object({
        rating: v.number(),
        comment: v.optional(v.string()),
        createdAt: v.number(),
        reviewerFirstName: v.string(),
        response: v.optional(
          v.object({ text: v.string(), createdAt: v.number() })
        ),
      })
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const empty = { page: [], isDone: true, continueCursor: "" };
    const resolved = await resolvePublicSeller(ctx, args.slug);
    if (!resolved) return empty;
    const sellerId = resolved.profile.userId;
    if (!(await hasEnoughReviews(ctx, sellerId))) return empty;

    const results = await ctx.db
      .query("reviews")
      .withIndex("by_reviewee_createdAt", (q) => q.eq("revieweeId", sellerId))
      .order("desc")
      .paginate(args.paginationOpts);

    const page = await Promise.all(
      results.page.map(async (review) => {
        const reviewer = await ctx.db
          .query("profiles")
          .withIndex("by_userId", (q) => q.eq("userId", review.reviewerId))
          .unique();
        return {
          rating: review.rating,
          comment: review.comment,
          createdAt: review.createdAt,
          // The account name first: a seller's public name can be a company.
          reviewerFirstName:
            firstWordOf(reviewer?.name ?? reviewer?.publicName) ?? "Buyer",
          response: review.response,
        };
      })
    );

    return {
      page,
      isDone: results.isDone,
      continueCursor: results.continueCursor,
    };
  },
});

/**
 * The slug for a seller's user id, so old `/profile/:userId` links can redirect
 * to `/sellers/:slug`. Null unless the user has a slug and a public lot (the
 * page would be `not_found` otherwise, and the slug carries their name).
 */
export const getSellerSlugByUserId = query({
  args: { userId: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", args.userId))
      .unique();
    if (!profile?.slug) return null;
    const lots = await recentPublicLots(ctx, profile.userId, 1);
    return lots.length > 0 ? profile.slug : null;
  },
});
