// app/convex/watchlist.ts
import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import type { PaginationOptions } from "convex/server";

import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { LotSummaryValidator, toLotSummaries } from "./auctions";
import { requireAuth, resolveUserId, getAuthUser } from "./lib/auth";
import { adjustWatcherCount } from "./lib/lotCounters";
import { ensureWatching } from "./lib/watching";
import type { Id, Doc } from "./_generated/dataModel";
import { rateLimited } from "./lib/rateLimit";
import { canViewLot, visibleLots } from "./lib/lotVisibility";

/** Lot statuses buyers can see (and therefore watch). */
const PUBLIC_LOT_STATUSES: readonly string[] = [
  "assigned",
  "under_consideration",
  "sold",
  "unsold",
];

/**
 * Handler for toggling a lot in the user's watchlist.
 * @param ctx - Convex mutation context
 * @param args - Handler arguments
 * @param args.lotId - ID of the lot to toggle
 * @param args.viewerId - Expected authenticated identity, if supplied
 * @param args.watching - Desired watched state, if supplied
 * @returns Promise<boolean>
 */
export const toggleWatchlistHandler = async (
  ctx: MutationCtx,
  args: { lotId: Id<"lots">; viewerId?: string; watching?: boolean }
) => {
  const authUser = await requireAuth(ctx);
  const userId = resolveUserId(authUser);
  if (!userId) throw new Error("Unable to determine user ID");
  if (args.viewerId !== undefined && args.viewerId !== userId)
    throw new Error("Account changed");

  const existing = await ctx.db
    .query("watchlist")
    .withIndex("by_user_lot", (q) =>
      q.eq("userId", userId).eq("lotId", args.lotId)
    )
    .first();

  if (existing && args.watching === true) return true;
  if (!existing && args.watching === false) return false;
  if (existing) {
    await ctx.db.delete("watchlist", existing._id);
    await adjustWatcherCount(ctx, args.lotId, -1);
    return false; // Not watched anymore
  } else {
    // Same visibility rule as the public lot query: only buyer-visible lots.
    const lot = await ctx.db.get("lots", args.lotId);
    if (
      !lot ||
      !PUBLIC_LOT_STATUSES.includes(lot.status) ||
      !(await canViewLot(ctx, lot))
    ) {
      throw new Error("Lot not found");
    }
    await ensureWatching(ctx, userId, args.lotId);
    return true; // Now watched
  }
};

/**
 * Toggle a lot in the user's watchlist.
 */
export const toggleWatchlist = mutation({
  args: {
    lotId: v.id("lots"),
    viewerId: v.optional(v.string()),
    watching: v.optional(v.boolean()),
  },
  returns: v.boolean(),
  handler: rateLimited("watch_toggle", toggleWatchlistHandler),
});

/**
 * Handler for checking if a lot is watched.
 * @param ctx - Convex query context
 * @param args - Handler arguments
 * @param args.lotId - ID of the lot to check
 * @returns Promise<boolean>
 */
export const isWatchedHandler = async (
  ctx: QueryCtx,
  args: { lotId: Id<"lots"> }
) => {
  try {
    const authUser = await getAuthUser(ctx);
    if (!authUser) return false;
    const userId = resolveUserId(authUser);
    if (!userId) return false;

    const existing = await ctx.db
      .query("watchlist")
      .withIndex("by_user_lot", (q) =>
        q.eq("userId", userId).eq("lotId", args.lotId)
      )
      .first();

    return !!existing;
  } catch (err) {
    if (!(err instanceof Error && err.message.includes("Unauthenticated"))) {
      console.error(`isWatched failure for lot ${args.lotId}:`, err);
    }
    return false;
  }
};

/**
 * Check if a specific lot is in the current user's watchlist.
 */
export const isWatched = query({
  args: { lotId: v.id("lots") },
  returns: v.boolean(),
  handler: isWatchedHandler,
});

/**
 * Look up up to 24 displayed lots for the current user, without scanning their
 * watchlist. Duplicate ids require only one indexed lookup.
 *
 * @param ctx - Convex query context
 * @param args - Displayed lot ids
 * @param args.lotIds - The lot ids to check
 * @param args.viewerId - Optional expected identity, to guard account transitions
 * @returns The requested ids watched by the current user
 */
export const getWatchedLotIdsForLotsHandler = async (
  ctx: QueryCtx,
  args: { lotIds: Id<"lots">[]; viewerId?: string }
) => {
  if (args.lotIds.length > 24) throw new Error("Too many lot IDs");
  const authUser = await getAuthUser(ctx);
  const userId = authUser ? resolveUserId(authUser) : null;
  if (!userId) return args.viewerId === undefined ? [] : null;
  if (args.viewerId !== undefined && args.viewerId !== userId) return null;
  const lotIds = [...new Set(args.lotIds)].sort();
  const rows = await Promise.all(
    lotIds.map((lotId) =>
      ctx.db
        .query("watchlist")
        .withIndex("by_user_lot", (q) =>
          q.eq("userId", userId).eq("lotId", lotId)
        )
        .first()
    )
  );
  return rows.flatMap((row) => (row ? [row.lotId] : []));
};

/** Return watched ids among a bounded selection of lots. */
export const getWatchedLotIdsForLots = query({
  args: { lotIds: v.array(v.id("lots")), viewerId: v.optional(v.string()) },
  returns: v.union(v.array(v.id("lots")), v.null()),
  handler: getWatchedLotIdsForLotsHandler,
});

/**
 * Handler for getting watched lots.
 * @param ctx - Convex query context
 * @param args - Handler arguments
 * @param args.paginationOpts - Convex pagination options
 * @returns Promise<PaginatedLots>
 */
export const getWatchedLotsHandler = async (
  ctx: QueryCtx,
  args: { paginationOpts: PaginationOptions }
) => {
  try {
    const authUser = await getAuthUser(ctx);
    if (!authUser)
      return {
        page: [],
        isDone: true,
        continueCursor: "",
        pageStatus: null,
        splitCursor: null,
      };
    const userId = resolveUserId(authUser);
    if (!userId)
      return {
        page: [],
        isDone: true,
        continueCursor: "",
        pageStatus: null,
        splitCursor: null,
      };

    const watchlist = await ctx.db
      .query("watchlist")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .paginate(args.paginationOpts);

    const lots = await Promise.all(
      watchlist.page.map(async (item: Doc<"watchlist">) => {
        const lot = await ctx.db.get("lots", item.lotId);
        return lot;
      })
    );

    const validLots = lots.filter(
      (lot): lot is NonNullable<typeof lot> => lot !== null
    );

    // Rows of lots the caller may not see are kept (the lot may come back), so
    // a page can hold fewer lots than asked for while `isDone` is false.
    const page = await toLotSummaries(
      ctx,
      await visibleLots(ctx, validLots),
      undefined,
      { cards: true }
    );

    return {
      ...watchlist,
      page,
    };
  } catch (err) {
    if (!(err instanceof Error && err.message.includes("Unauthenticated"))) {
      console.error("getWatchedLots failure:", err);
    }
    return {
      page: [],
      isDone: true,
      continueCursor: "",
      pageStatus: null,
      splitCursor: null,
    };
  }
};

/**
 * Retrieve all lots in the current user's watchlist.
 */
export const getWatchedLots = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(LotSummaryValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
    pageStatus: v.optional(v.union(v.string(), v.null())),
    splitCursor: v.optional(v.union(v.string(), v.null())),
  }),
  handler: getWatchedLotsHandler,
});

/** Watchlist rows counted for the "Watching" tab. */
const WATCHING_COUNT_CAP = 500;

/**
 * How many lots the Watching tab lists, at most {@link WATCHING_COUNT_CAP}.
 *
 * @param ctx - Convex query context
 * @returns The count, 0 when signed out
 */
export const getWatchedCountHandler = async (ctx: QueryCtx) => {
  const authUser = await getAuthUser(ctx);
  const userId = authUser ? resolveUserId(authUser) : null;
  if (!userId) return 0;

  const rows = await ctx.db
    .query("watchlist")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(WATCHING_COUNT_CAP);
  const lots = await Promise.all(
    rows.map((row) => ctx.db.get("lots", row.lotId))
  );
  const listed = await visibleLots(
    ctx,
    lots.filter((lot): lot is Doc<"lots"> => lot !== null)
  );
  return listed.length;
};

/**
 * The Watching tab's count.
 */
export const getWatchedCount = query({
  args: {},
  returns: v.number(),
  handler: getWatchedCountHandler,
});

/**
 * Handler for getting watched lot IDs.
 * @param ctx - Convex query context
 * @returns Promise<Id<"lots">[]>
 */
export const getWatchedLotIdsHandler = async (ctx: QueryCtx) => {
  try {
    const authUser = await getAuthUser(ctx);
    if (!authUser) return [];
    const userId = resolveUserId(authUser);
    if (!userId) return [];

    // Convex permits only one paginate call per function. Read one extra row
    // to detect truncation while retaining the original 1,000-ID API limit.
    const rows = await ctx.db
      .query("watchlist")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(1001);
    if (rows.length > 1000)
      console.warn("getWatchedLotIds truncated after 1000 rows");
    return rows.slice(0, 1000).map((row) => row.lotId);
  } catch (err) {
    if (!(err instanceof Error && err.message.includes("Unauthenticated"))) {
      console.error("getWatchedLotIds failure:", err);
    }
    return [];
  }
};

/**
 * Batch-fetch the set of all watched lot IDs for the current user.
 */
export const getWatchedLotIds = query({
  args: {},
  returns: v.array(v.id("lots")),
  handler: getWatchedLotIdsHandler,
});
