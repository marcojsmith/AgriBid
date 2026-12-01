import { v } from "convex/values";

import { query, type QueryCtx, getAuthenticatedUserId } from "./shared";
import { countUpTo } from "../../admin_utils";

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
