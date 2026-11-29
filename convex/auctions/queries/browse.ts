import { v } from "convex/values";
import type { PaginationOptions } from "convex/server";

import { paginationOptsValidator, query, type QueryCtx } from "./shared";
import type { Doc, Id } from "../../_generated/dataModel";
import {
  toLotSummaries,
  LotSummaryValidator,
  toLotDetail,
  LotDetailValidator,
} from "../helpers";
import { getAuthenticatedProfile } from "../../lib/auth";
import { parseOffsetCursor } from "../../lib/pagination";
import { sellerResponseTimeValidator } from "../../lib/provinces";
import { countQuery, countUpTo } from "../../admin_utils";
import { getSellerRatingSummary, MIN_PUBLIC_REVIEWS } from "../../reviews";
import { canSeeSellerPrivate } from "../../lib/viewer";
import { MAX_RESULTS_CAP } from "../../constants";

/** Newest sold lots averaged for the owner-only average sale price. */
const AVG_SALE_PRICE_SAMPLE = 200;

type StatusFilter = "active" | "closed" | "all";

/** Arguments for getActiveLots query */
// Type alias (not interface): Convex derives the query's FunctionReference args
// type from this handler args type — interfaces break that inference.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- see comment above
export type ActiveAuctionsArgs = {
  paginationOpts: PaginationOptions;
  search?: string;
  make?: string;
  minYear?: number;
  maxYear?: number;
  minPrice?: number;
  maxPrice?: number;
  maxHours?: number;
  statusFilter?: StatusFilter;
  /** Scope results to a single auction container (marketplace event page). */
  auctionId?: Id<"auctions">;
};

function statusesForFilter(
  filter: StatusFilter
): ("assigned" | "under_consideration" | "sold" | "unsold")[] {
  if (filter === "active") return ["assigned"];
  if (filter === "closed") return ["under_consideration", "sold", "unsold"];
  return ["assigned", "under_consideration", "sold", "unsold"];
}

/**
 * Determines whether a lot is currently live and biddable.
 *
 * A lot is live when it is `assigned` to a parent auction that is `published`
 * and whose effective window is currently open
 * (`auctionStartTime <= now < extendedEndTime ?? auctionEndTime`).
 *
 * @param ctx - Convex Query context used to resolve the parent auction
 * @param lot - The lot document to check
 * @returns True if the lot is live and biddable
 */
async function isLotLive(ctx: QueryCtx, lot: Doc<"lots">): Promise<boolean> {
  if (lot.status !== "assigned" || !lot.auctionId) return false;

  const auction = await ctx.db.get("auctions", lot.auctionId);
  if (auction?.status !== "published") return false;

  const now = Date.now();
  const effectiveEndTime = lot.extendedEndTime ?? auction.endTime;
  return auction.startTime <= now && now < effectiveEndTime;
}

/**
 * Manual filter check for lots.
 * Used when database-level filtering is limited (e.g., after search).
 *
 * @param lot - The lot document to check
 * @param args - Filter arguments to match against
 * @returns True if the lot matches all filter criteria
 */
function matchesLotFilter(
  lot: Doc<"lots">,
  args: Partial<ActiveAuctionsArgs>
): boolean {
  if (args.auctionId !== undefined && lot.auctionId !== args.auctionId)
    return false;
  if (args.make !== undefined && lot.make !== args.make) return false;
  // A stored year or hours value of 0 means "unknown" (imported lots, drafts):
  // it never matches a year range or an hours cap.
  if (
    (args.minYear !== undefined || args.maxYear !== undefined) &&
    lot.year === 0
  )
    return false;
  if (args.minYear !== undefined && lot.year < args.minYear) return false;
  if (args.maxYear !== undefined && lot.year > args.maxYear) return false;
  if (args.minPrice !== undefined && lot.currentPrice < args.minPrice)
    return false;
  if (args.maxPrice !== undefined && lot.currentPrice > args.maxPrice)
    return false;
  if (
    args.maxHours !== undefined &&
    (lot.operatingHours === 0 || lot.operatingHours > args.maxHours)
  )
    return false;
  return true;
}

/**
 * Returns paginated active lots with optional filtering.
 * Supports search, make, year range, price range, and hours filtering.
 * When `auctionId` is provided, results are scoped to that auction's lots;
 * a missing or draft auction yields an empty page (drafts are never exposed).
 *
 * "Active" is derived at query time: a lot must be `assigned` to a published,
 * currently in-window parent auction. Because that requires joining the parent
 * auction, active queries (and searches) are filtered in memory after an
 * indexed scan bounded by MAX_RESULTS_CAP, then paginated manually.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments including pagination options and filters
 * @returns Paginated lot results with total count
 */
export const getActiveLotsHandler = async (
  ctx: QueryCtx,
  args: ActiveAuctionsArgs
) => {
  const statusFilter = args.statusFilter ?? "active";
  const statuses = statusesForFilter(statusFilter);
  const requiresWindowCheck = statusFilter === "active";
  const { auctionId } = args;

  // Draft auctions are never exposed publicly (see getPublishedAuctionHandler);
  // a missing id can only come from a stale URL, so both yield an empty page.
  if (auctionId !== undefined) {
    const auction = await ctx.db.get("auctions", auctionId);
    if (!auction || auction.status === "draft") {
      return { page: [], isDone: true, continueCursor: "", totalCount: 0 };
    }
  }

  const getBaseQuery = () => {
    const lotsQuery = ctx.db.query("lots");

    if (args.search) {
      if (statuses.length === 1) {
        return lotsQuery.withSearchIndex("search_title", (q) =>
          q.search("title", args.search ?? "").eq("status", statuses[0])
        );
      }
      return lotsQuery.withSearchIndex("search_title_simple", (q) =>
        q.search("title", args.search ?? "")
      );
    }

    if (args.make) {
      if (statuses.length === 1) {
        return lotsQuery.withIndex("by_status_make", (q) =>
          q.eq("status", statuses[0]).eq("make", args.make ?? "")
        );
      }
      return lotsQuery
        .order("desc")
        .filter((q) => q.eq(q.field("make"), args.make ?? ""));
    }

    if (args.minYear !== undefined || args.maxYear !== undefined) {
      if (statuses.length === 1) {
        return lotsQuery.withIndex("by_status_year", (q) => {
          if (args.minYear !== undefined && args.maxYear !== undefined) {
            return q
              .eq("status", statuses[0])
              .gte("year", Math.max(1, args.minYear))
              .lte("year", args.maxYear);
          }
          if (args.minYear !== undefined) {
            return q
              .eq("status", statuses[0])
              .gte("year", Math.max(1, args.minYear));
          }
          return q
            .eq("status", statuses[0])
            .gte("year", 1)
            .lte("year", args.maxYear ?? 0);
        });
      }
      return lotsQuery.order("desc");
    }

    if (auctionId !== undefined) {
      return lotsQuery
        .withIndex("by_auctionId", (q) => q.eq("auctionId", auctionId))
        .order("desc");
    }

    if (statuses.length === 1) {
      return lotsQuery
        .withIndex("by_status", (q) => q.eq("status", statuses[0]))
        .order("desc");
    }
    return lotsQuery.order("desc");
  };

  const getFilteredQuery = () => {
    const q = getBaseQuery();

    return q.filter((f) => {
      const expressions = [];

      // The status index/eq is not applied at the DB level when scoping by
      // auctionId (by_auctionId has no status field), so enforce it here —
      // even for a single status.
      if (statuses.length > 1 || auctionId !== undefined) {
        expressions.push(
          f.or(...statuses.map((s) => f.eq(f.field("status"), s)))
        );
      }

      if (auctionId !== undefined) {
        expressions.push(f.eq(f.field("auctionId"), auctionId));
      }

      if (args.make !== undefined) {
        expressions.push(f.eq(f.field("make"), args.make));
      }

      if (args.minYear !== undefined || args.maxYear !== undefined)
        expressions.push(
          f.gte(f.field("year"), Math.max(1, args.minYear ?? 1))
        );
      if (args.maxYear !== undefined)
        expressions.push(f.lte(f.field("year"), args.maxYear));
      if (args.minPrice !== undefined)
        expressions.push(f.gte(f.field("currentPrice"), args.minPrice));
      if (args.maxPrice !== undefined)
        expressions.push(f.lte(f.field("currentPrice"), args.maxPrice));

      return expressions.length > 0 ? f.and(...expressions) : true;
    });
  };

  if (requiresWindowCheck || args.search) {
    // For active/search we fetch all potentially matching items (up to cap) and
    // filter them manually, so the derived liveness check and accurate
    // totalCount/non-empty pages are preserved when filters are combined.
    const allResults = await getFilteredQuery().take(MAX_RESULTS_CAP + 1);

    const filteredResults: Doc<"lots">[] = [];
    for (const lot of allResults) {
      if (!matchesLotFilter(lot, args)) continue;
      if (requiresWindowCheck && !(await isLotLive(ctx, lot))) continue;
      filteredResults.push(lot);
    }

    const totalCount =
      filteredResults.length > MAX_RESULTS_CAP
        ? "1000+"
        : filteredResults.length;

    // Apply manual pagination to the filtered results
    const numItems = args.paginationOpts.numItems;
    const startIndex = parseOffsetCursor(args.paginationOpts.cursor);

    const paginatedSlice = filteredResults.slice(
      startIndex,
      startIndex + numItems
    );

    const page = await toLotSummaries(ctx, paginatedSlice);

    const nextIndex = startIndex + numItems;
    const isDone = filteredResults.length <= nextIndex;

    return {
      page,
      isDone,
      continueCursor: isDone ? "" : nextIndex.toString(),
      totalCount,
    };
  }

  // Stops after MAX_RESULTS_CAP + 1 matching lots instead of collecting every
  // match. The query carries a .filter(), so when fewer lots match Convex may
  // still scan the rest of the index range (no worse than the old collect()).
  const [results, total] = await Promise.all([
    getFilteredQuery().paginate(args.paginationOpts),
    countUpTo(getFilteredQuery(), MAX_RESULTS_CAP),
  ]);

  const page = await toLotSummaries(ctx, results.page);

  const finalTotalCount = total.capped ? "1000+" : total.count;

  return {
    ...results,
    page,
    totalCount: finalTotalCount,
  };
};

/**
 * Query: Get paginated list of active lots with filtering.
 * Args: paginationOpts, search, make, minYear, maxYear, minPrice, maxPrice, maxHours, statusFilter, auctionId
 *
 * @returns Paginated lot results
 */
export const getActiveLots = query({
  args: {
    paginationOpts: paginationOptsValidator,
    search: v.optional(v.string()),
    make: v.optional(v.string()),
    minYear: v.optional(v.number()),
    maxYear: v.optional(v.number()),
    minPrice: v.optional(v.number()),
    maxPrice: v.optional(v.number()),
    maxHours: v.optional(v.number()),
    statusFilter: v.optional(
      v.union(v.literal("active"), v.literal("closed"), v.literal("all"))
    ),
    auctionId: v.optional(v.id("auctions")),
  },
  returns: v.object({
    page: v.array(LotSummaryValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
    pageStatus: v.optional(
      v.union(
        v.literal("SplitRequired"),
        v.literal("SplitRecommended"),
        v.null()
      )
    ),
    splitCursor: v.optional(v.union(v.string(), v.null())),
    totalCount: v.union(v.number(), v.string()),
  }),
  handler: getActiveLotsHandler,
});

/**
 * Returns up to 4 active lots with the same make, excluding the given lot.
 * Used for the "More from this make" related lots section on LotDetail.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @param args.make - Equipment make to match
 * @param args.excludeId - Lot ID to exclude (the current lot)
 * @returns Array of matching lot summaries (max 4)
 */
export const getRelatedLots = query({
  args: {
    make: v.string(),
    excludeId: v.id("lots"),
  },
  returns: v.array(LotSummaryValidator),
  handler: async (ctx, args) => {
    const candidates = await ctx.db
      .query("lots")
      .withIndex("by_status_make", (q) =>
        q.eq("status", "assigned").eq("make", args.make)
      )
      .filter((q) => q.neq(q.field("_id"), args.excludeId))
      .take(MAX_RESULTS_CAP + 1);

    const related: Doc<"lots">[] = [];
    for (const lot of candidates) {
      if (await isLotLive(ctx, lot)) related.push(lot);
      if (related.length >= 4) break;
    }

    return await toLotSummaries(ctx, related);
  },
});

/**
 * Returns list of active equipment makes for filter dropdowns.
 *
 * Uses the `by_isActive` index for rows where `isActive` is explicitly `true`.
 * Rows where `isActive` is `undefined` (legacy) are also considered active and
 * require a table scan since undefined values are not indexed.
 *
 * @param ctx - Convex Query context
 * @returns Array of unique equipment makes
 */
export const getActiveMakesHandler = async (ctx: QueryCtx) => {
  // Query indexed rows: isActive === true
  const activeMetadata = await ctx.db
    .query("equipmentMetadata")
    .withIndex("by_isActive", (q) => q.eq("isActive", true))
    .collect();

  // Query unindexed rows: isActive === undefined (legacy data)
  // This requires a scan, but undefined values are expected to be rare after migration
  const undefinedMetadata = await ctx.db
    .query("equipmentMetadata")
    .filter((q) => q.eq(q.field("isActive"), undefined))
    .collect();

  const allMetadata = [...activeMetadata, ...undefinedMetadata];
  const makes = Array.from(new Set(allMetadata.map((m) => m.make))).sort();
  return makes;
};

/**
 * Query: Get list of active equipment makes.
 * Args: (none)
 *
 * @returns Array of equipment makes
 */
export const getActiveMakes = query({
  args: {},
  returns: v.array(v.string()),
  handler: getActiveMakesHandler,
});

/**
 * Returns a single lot by ID with full details including all images and seller email.
 * Returns null if the lot is not found or not accessible (non-public lots require auth).
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @param args.lotId - The lot ID to fetch
 * @returns The lot with full details or null if not found
 */
export const getLotByIdHandler = async (
  ctx: QueryCtx,
  args: { lotId: Id<"lots"> }
) => {
  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot) return null;

  const PUBLIC_STATUSES = ["assigned", "under_consideration", "sold", "unsold"];
  if (!PUBLIC_STATUSES.includes(lot.status)) {
    const auth = await getAuthenticatedProfile(ctx);
    if (!auth?.profile) return null;

    const isAdmin = auth.profile.role === "admin";
    const isOwner =
      lot.sellerId === auth.authUser._id || lot.sellerId === auth.userId;

    if (!isAdmin && !isOwner) return null;
  }

  return await toLotDetail(ctx, lot);
};

/**
 * Query: Get lot by ID with full details.
 * Args: lotId
 *
 * @returns Lot detail or null
 */
export const getLotById = query({
  args: { lotId: v.id("lots") },
  returns: v.union(v.null(), LotDetailValidator),
  handler: getLotByIdHandler,
});

/**
 * Returns seller profile info: items sold, listings, rating and public details.
 *
 * The private fields (KYC status, verification flags, bids placed and average
 * sale price) are only returned to the seller themselves and to admins; every
 * other caller, signed in or not, gets them left out. The rating is hidden
 * until the seller has {@link MIN_PUBLIC_REVIEWS} reviews, except for the
 * seller and admins. `itemsSold` and `activeListings` stop at
 * {@link MAX_RESULTS_CAP}.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @param args.sellerId - The seller user ID
 * @returns Seller profile information or null if not found
 */
export const getSellerInfoHandler = async (
  ctx: QueryCtx,
  args: { sellerId: string }
) => {
  const sellerId = args.sellerId;

  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", sellerId))
    .unique();

  if (!profile) return null;

  // Public: both counts stop at MAX_RESULTS_CAP so a big seller can't push
  // this query over the read limit.
  const [sold, active, rating, canSeePrivate] = await Promise.all([
    countUpTo(
      ctx.db
        .query("lots")
        .withIndex("by_seller_status", (q) =>
          q.eq("sellerId", sellerId).eq("status", "sold")
        ),
      MAX_RESULTS_CAP
    ),
    countUpTo(
      ctx.db
        .query("lots")
        .withIndex("by_seller_status", (q) =>
          q.eq("sellerId", sellerId).eq("status", "assigned")
        ),
      MAX_RESULTS_CAP
    ),
    getSellerRatingSummary(ctx, sellerId),
    canSeeSellerPrivate(ctx, sellerId),
  ]);

  const showRating = canSeePrivate || rating.reviewCount >= MIN_PUBLIC_REVIEWS;
  const soldCount = sold.count;
  const activeLots = active.count;

  const base = {
    // Never the account's full name for the public: that is the seller's
    // public name ("Thandi N." or the business name).
    name: canSeePrivate ? profile.name : profile.publicName,
    role: profile.role,
    createdAt: profile.createdAt,
    itemsSold: soldCount,
    activeListings: activeLots,
    totalListings: soldCount + activeLots,
    bio: profile.bio,
    companyName: profile.companyName,
    location: profile.location,
    sellerResponseTime: profile.sellerResponseTime,
    avgRating: showRating ? rating.avgRating : undefined,
    reviewCount: showRating ? rating.reviewCount : 0,
  };

  if (!canSeePrivate) {
    // Same shape for everyone; the private fields are simply absent.
    return {
      ...base,
      isVerified: undefined,
      kycStatus: undefined,
      emailVerified: undefined,
      phoneVerified: undefined,
      bankingVerified: undefined,
      taxNumberVerified: undefined,
      bidsPlaced: undefined,
      avgSalePrice: undefined,
    };
  }

  const [soldLots, bidsPlaced] = await Promise.all([
    ctx.db
      .query("lots")
      .withIndex("by_seller_status", (q) =>
        q.eq("sellerId", sellerId).eq("status", "sold")
      )
      .order("desc")
      .take(AVG_SALE_PRICE_SAMPLE),
    countQuery(
      ctx.db
        .query("bids")
        .withIndex("by_bidder", (q) => q.eq("bidderId", sellerId))
    ),
  ]);
  const totalSoldPrice = soldLots.reduce(
    (sum, lot) => sum + lot.currentPrice,
    0
  );

  return {
    ...base,
    isVerified: profile.isVerified,
    kycStatus: profile.kycStatus,
    emailVerified: profile.emailVerified,
    phoneVerified: profile.phoneVerified,
    bankingVerified: profile.bankingVerified,
    taxNumberVerified: profile.taxNumberVerified,
    bidsPlaced,
    avgSalePrice:
      soldLots.length > 0
        ? Math.round(totalSoldPrice / soldLots.length)
        : undefined,
  };
};

/**
 * Query: Get seller profile information.
 * Args: sellerId
 *
 * The private fields (KYC status, verification flags, bids placed, average sale
 * price) are returned only to the seller and to admins.
 *
 * @returns Seller profile or null
 */
export const getSellerInfo = query({
  args: { sellerId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      name: v.optional(v.string()),
      role: v.string(),
      createdAt: v.optional(v.number()),
      itemsSold: v.number(),
      activeListings: v.number(),
      totalListings: v.number(),
      bio: v.optional(v.string()),
      companyName: v.optional(v.string()),
      location: v.optional(v.string()),
      sellerResponseTime: v.optional(sellerResponseTimeValidator),
      avgRating: v.optional(v.number()),
      reviewCount: v.number(),
      // Owner and admin only:
      isVerified: v.optional(v.boolean()),
      kycStatus: v.optional(
        v.union(
          v.literal("pending"),
          v.literal("verified"),
          v.literal("rejected")
        )
      ),
      emailVerified: v.optional(v.boolean()),
      phoneVerified: v.optional(v.boolean()),
      bankingVerified: v.optional(v.boolean()),
      taxNumberVerified: v.optional(v.boolean()),
      bidsPlaced: v.optional(v.number()),
      avgSalePrice: v.optional(v.number()),
    })
  ),
  handler: getSellerInfoHandler,
});

/**
 * Returns paginated listings for a specific seller.
 * When `statusFilter` is provided, only listings with that status are returned
 * (via the `by_seller_status` index); otherwise both active and sold listings
 * are returned (via the `by_seller` index with an in-memory status filter).
 *
 * The public "active" filter maps to a lot's stored `assigned` status.
 * `totalCount` stops at {@link MAX_RESULTS_CAP}.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @param args.userId - The seller's user ID
 * @param args.statusFilter - Optional status to filter by ("active" or "sold")
 * @param args.paginationOpts - Pagination options
 * @returns Paginated seller listings
 */
export const getSellerListingsHandler = async (
  ctx: QueryCtx,
  args: {
    userId: string;
    statusFilter?: "active" | "sold";
    paginationOpts: PaginationOptions;
  }
) => {
  const { userId, statusFilter, paginationOpts } = args;

  const getListingsQuery = () => {
    if (statusFilter !== undefined) {
      const status = statusFilter === "active" ? "assigned" : "sold";
      return ctx.db
        .query("lots")
        .withIndex("by_seller_status", (q) =>
          q.eq("sellerId", userId).eq("status", status)
        );
    }
    return ctx.db
      .query("lots")
      .withIndex("by_seller", (q) => q.eq("sellerId", userId))
      .filter((q) =>
        q.or(
          q.eq(q.field("status"), "assigned"),
          q.eq(q.field("status"), "sold")
        )
      );
  };

  // Public: the total stops at MAX_RESULTS_CAP (reads at most one more lot).
  const [results, total] = await Promise.all([
    getListingsQuery().paginate(paginationOpts),
    countUpTo(getListingsQuery(), MAX_RESULTS_CAP),
  ]);

  const page = await toLotSummaries(ctx, results.page);

  return {
    ...results,
    page,
    totalCount: total.count,
  };
};

/**
 * Query: Get paginated seller listings.
 * Args: userId, statusFilter (optional), paginationOpts
 *
 * @returns Paginated listings
 */
export const getSellerListings = query({
  args: {
    userId: v.string(),
    statusFilter: v.optional(v.union(v.literal("active"), v.literal("sold"))),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(LotSummaryValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
    totalCount: v.number(),
    pageStatus: v.optional(
      v.union(
        v.literal("SplitRequired"),
        v.literal("SplitRecommended"),
        v.null()
      )
    ),
    splitCursor: v.optional(v.union(v.string(), v.null())),
  }),
  handler: getSellerListingsHandler,
});
