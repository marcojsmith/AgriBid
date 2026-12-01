import { v } from "convex/values";

import {
  paginationOptsValidator,
  query,
  type QueryCtx,
  OwnerLotSummaryValidator,
  getAuthenticatedUserId,
  unauthenticatedPaginatedResult,
  type PaginationOptions,
} from "./shared";
import { toOwnerLotSummaries } from "../helpers";
import { countQuery, countUpTo } from "../../admin_utils";

/**
 * Returns paginated listings for the authenticated user.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @param args.paginationOpts - Pagination options
 * @returns Paginated listings
 */
export const getMyListingsHandler = async (
  ctx: QueryCtx,
  args: { paginationOpts: PaginationOptions }
) => {
  const userId = await getAuthenticatedUserId(ctx);
  if (!userId) return { ...unauthenticatedPaginatedResult(), page: [] };

  const listingsQuery = ctx.db
    .query("lots")
    .withIndex("by_seller", (q) => q.eq("sellerId", userId));

  const [results, totalCount] = await Promise.all([
    listingsQuery.paginate(args.paginationOpts),
    countQuery(
      ctx.db
        .query("lots")
        .withIndex("by_seller", (q) => q.eq("sellerId", userId))
    ),
  ]);

  const page = await toOwnerLotSummaries(ctx, results.page);

  return {
    ...results,
    page,
    totalCount,
  };
};

/**
 * Query: Get user's listings.
 * Args: paginationOpts
 *
 * @returns Paginated listings
 */
export const getMyListings = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(OwnerLotSummaryValidator),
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
  handler: getMyListingsHandler,
});

/**
 * Returns the count of user's listings, optionally filtered by status.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @param args.status - Optional status filter
 * @returns The listing count
 */
export const getMyListingsCountHandler = async (
  ctx: QueryCtx,
  args: { status?: string }
) => {
  const userId = await getAuthenticatedUserId(ctx);
  if (!userId) return 0;

  let baseQuery;

  if (args.status && args.status !== "all") {
    // The UI's "active" filter maps to a lot's stored `assigned` status.
    const status = (args.status === "active" ? "assigned" : args.status) as
      | "draft"
      | "pending_review"
      | "approved"
      | "assigned"
      | "under_consideration"
      | "sold"
      | "unsold"
      | "rejected";
    baseQuery = ctx.db
      .query("lots")
      .withIndex("by_seller_status", (q) =>
        q.eq("sellerId", userId).eq("status", status)
      );
  } else {
    baseQuery = ctx.db
      .query("lots")
      .withIndex("by_seller", (q) => q.eq("sellerId", userId));
  }

  return await countQuery(baseQuery);
};

/**
 * Query: Get user's listings count.
 * Args: status (optional)
 *
 * @returns The listing count
 */
export const getMyListingsCount = query({
  args: { status: v.optional(v.string()) },
  returns: v.number(),
  handler: getMyListingsCountHandler,
});

/** Each status count stops here (Account shows the numbers as they are). */
export const STATS_COUNT_CAP = 1000;

/** The statuses the stats report, in their stored form. */
const STATS_STATUSES = [
  "draft",
  "pending_review",
  "approved",
  "assigned",
  "under_consideration",
  "sold",
  "unsold",
  "rejected",
] as const;

/**
 * Returns breakdown of user's listings by status (draft, pending_review, active, sold, etc).
 * One bounded indexed count per status (at most {@link STATS_COUNT_CAP} each),
 * so a seller with many lots never makes it read their whole inventory.
 *
 * @param ctx - Convex Query context
 * @returns Listing statistics by status
 */
export const getMyListingsStatsHandler = async (ctx: QueryCtx) => {
  const userId = await getAuthenticatedUserId(ctx);
  if (!userId)
    return {
      all: 0,
      draft: 0,
      pending_review: 0,
      active: 0,
      under_consideration: 0,
      sold: 0,
      unsold: 0,
      rejected: 0,
    };

  const counts = await Promise.all(
    STATS_STATUSES.map(async (status) => {
      const { count } = await countUpTo(
        ctx.db
          .query("lots")
          .withIndex("by_seller_status", (q) =>
            q.eq("sellerId", userId).eq("status", status)
          ),
        STATS_COUNT_CAP
      );
      return count;
    })
  );
  const [
    draft,
    pendingReview,
    approved,
    assigned,
    underConsideration,
    sold,
    unsold,
    rejected,
  ] = counts;

  return {
    all: counts.reduce((sum, n) => sum + n, 0),
    draft,
    pending_review: pendingReview,
    // Both pre-sale states surface as "active" in the seller dashboard.
    active: approved + assigned,
    under_consideration: underConsideration,
    sold,
    unsold,
    rejected,
  };
};

/**
 * Query: Get user's listings statistics.
 * Args: (none)
 *
 * @returns Listing statistics
 */
export const getMyListingsStats = query({
  args: {},
  returns: v.object({
    all: v.number(),
    draft: v.number(),
    pending_review: v.number(),
    active: v.number(),
    under_consideration: v.number(),
    sold: v.number(),
    unsold: v.number(),
    rejected: v.number(),
  }),
  handler: getMyListingsStatsHandler,
});
