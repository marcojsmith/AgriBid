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
import { canViewLot } from "../../lib/lotVisibility";
import { parseOffsetCursor } from "../../lib/pagination";
import { countUpTo } from "../../admin_utils";
import { pickLeadImageRef } from "../../lib/lotSpecs";
import { cardPhotoValidator, resolveCardPhoto } from "../../lib/photoViews";
import { resolveUrlCached } from "../../image_cache";
import { getBidCount, getWatcherCount } from "../../lib/lotCounters";
import { MAX_RESULTS_CAP } from "../../constants";
import { lotCloseTime } from "../../lib/lotClose";

type StatusFilter = "active" | "closed" | "all";

/** Arguments for getActiveLots query */
// Type alias (not interface): Convex derives the query's FunctionReference args
// type from this handler args type — interfaces break that inference.
export type ActiveAuctionsArgs = {
  paginationOpts: PaginationOptions;
  search?: string;
  make?: string;
  /** A category id as it came from the URL; one that matches nothing is fine. */
  categoryId?: string;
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
 * The close time of a lot whose sale has opened: an `assigned` lot of a
 * `published` sale with `startTime <= now`. The set of such lots does not
 * shrink as time passes, so page offsets can index it.
 *
 * @param ctx - Convex Query context used to resolve the parent auction
 * @param lot - The lot document to check
 * @returns The lot's close time, or null when the sale has not opened
 */
async function openedLotEnd(
  ctx: QueryCtx,
  lot: Doc<"lots">
): Promise<number | null> {
  if (lot.status !== "assigned" || !lot.auctionId) return null;

  const auction = await ctx.db.get("auctions", lot.auctionId);
  if (auction?.status !== "published") return null;
  if (auction.startTime > Date.now()) return null;
  return lotCloseTime(lot, auction);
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
  if (args.categoryId !== undefined && lot.categoryId !== args.categoryId)
    return false;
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
 * Finds the lot documents of one page. A search returns title matches first,
 * then matches on the rest of `searchText` by status; Convex looks at no more than 1,024
 * hits of each. Supports search, make, year range, price
 * range, and hours filtering. When `auctionId` is provided, results are scoped
 * to that auction's lots; a missing or draft auction yields an empty page.
 * Lots of draft sales and lots hidden by reports are never returned.
 *
 * "Active" is derived at query time, so active queries (and searches) are
 * filtered in memory after an indexed scan bounded by MAX_RESULTS_CAP, then
 * paginated manually. Offsets index the lots of opened sales, ended or not, and
 * ended lots are dropped from the slice: the clock can then never shift a lot
 * past a page boundary. A page may hold fewer lots than asked for, or none,
 * while `isDone` is false.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments including pagination options and filters
 * @returns The page of lot documents, the paging fields and the total count
 */
const findLots = async (ctx: QueryCtx, args: ActiveAuctionsArgs) => {
  const statusFilter = args.statusFilter ?? "active";
  const statuses = statusesForFilter(statusFilter);
  const requiresWindowCheck = statusFilter === "active";
  const { auctionId } = args;

  // Draft auctions are never exposed publicly (see getPublishedAuctionHandler);
  // a missing id can only come from a stale URL, so both yield an empty page.
  if (auctionId !== undefined) {
    const auction = await ctx.db.get("auctions", auctionId);
    if (!auction || auction.status === "draft") {
      return { lots: [], isDone: true, continueCursor: "", totalCount: 0 };
    }
  }

  // Every draft sale is read, so none can slip past the filter. Should there
  // ever be too many to read, the query fails rather than showing their lots.
  const draftSales = await ctx.db
    .query("auctions")
    .withIndex("by_status", (q) => q.eq("status", "draft"))
    .collect();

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

  // Matches beyond the title (ADR 0045), one public status at a time. Equality
  // filters go into the index so Convex's cap on search hits applies after
  // them, and no hit is spent on a lot the public may not see.
  const searchTextQuery = (search: string, status: (typeof statuses)[number]) =>
    ctx.db.query("lots").withSearchIndex("search_text", (q) => {
      let filtered = q.search("searchText", search).eq("status", status);
      if (args.make !== undefined) filtered = filtered.eq("make", args.make);
      if (args.categoryId !== undefined) {
        filtered = filtered.eq(
          "categoryId",
          args.categoryId as Id<"equipmentCategories">
        );
      }
      if (auctionId !== undefined) {
        filtered = filtered.eq("auctionId", auctionId);
      }
      return filtered;
    });

  const getFilteredQuery = (
    q: ReturnType<typeof getBaseQuery> = getBaseQuery()
  ) => {
    return q.filter((f) => {
      const expressions = [f.neq(f.field("hiddenByFlags"), true)];
      for (const sale of draftSales) {
        expressions.push(f.neq(f.field("auctionId"), sale._id));
      }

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

      if (args.categoryId !== undefined) {
        expressions.push(
          f.eq(
            f.field("categoryId"),
            args.categoryId as Id<"equipmentCategories">
          )
        );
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

      return f.and(...expressions);
    });
  };

  if (requiresWindowCheck || args.search) {
    // For active/search we fetch all potentially matching items (up to cap) and
    // filter them manually, so the derived liveness check and accurate
    // totalCount/non-empty pages are preserved when filters are combined.
    const allResults = await getFilteredQuery().take(MAX_RESULTS_CAP + 1);

    // Title matches keep their order and come first; lots matching only on the
    // rest of their search text follow, status by status, so offsets run across
    // all of them. The statuses share one read allowance.
    if (args.search) {
      const titleIds = new Set(allResults.map((lot) => lot._id));
      let allowance = MAX_RESULTS_CAP + 1;
      for (const status of statuses) {
        if (allowance === 0) break;
        const textHits = await getFilteredQuery(
          searchTextQuery(args.search, status)
        ).take(allowance);
        allowance -= textHits.length;
        allResults.push(...textHits.filter((lot) => !titleIds.has(lot._id)));
      }
    }

    // `matched` is what offsets index; `isOpen` marks the part shown now.
    const matched: { lot: Doc<"lots">; isOpen: boolean }[] = [];
    const now = Date.now();
    for (const lot of allResults) {
      if (!matchesLotFilter(lot, args)) continue;
      let isOpen = true;
      if (requiresWindowCheck) {
        const end = await openedLotEnd(ctx, lot);
        if (end === null) continue;
        isOpen = now < end;
      }
      matched.push({ lot, isOpen });
    }

    const openCount = matched.filter((entry) => entry.isOpen).length;
    const totalCount = openCount > MAX_RESULTS_CAP ? "1000+" : openCount;

    const startIndex = parseOffsetCursor(args.paginationOpts.cursor);
    const nextIndex = startIndex + args.paginationOpts.numItems;
    const lots = matched
      .slice(startIndex, nextIndex)
      .filter((entry) => entry.isOpen)
      .map((entry) => entry.lot);
    // Ended lots never reopen without a data change, so a tail holding none
    // that is open is finished.
    const isDone = !matched.slice(nextIndex).some((entry) => entry.isOpen);

    return {
      lots,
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

  const { page, ...paging } = results;

  return {
    ...paging,
    lots: page,
    totalCount: total.capped ? "1000+" : total.count,
  };
};

/**
 * One page of lot summaries. See {@link findLots} for the filtering and paging.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @returns Paginated lot results with total count
 */
export const getActiveLotsHandler = async (
  ctx: QueryCtx,
  args: ActiveAuctionsArgs
) => {
  const { lots, ...paging } = await findLots(ctx, args);
  return { ...paging, page: await toLotSummaries(ctx, lots) };
};

/** A search result: the public summary plus what its lot card shows. */
export const BrowseLotValidator = v.object({
  ...LotSummaryValidator.fields,
  bids: v.number(),
  watchers: v.number(),
  /** The photo the home grid leads with. */
  leadImageUrl: v.optional(v.string()),
  leadImageCard: v.optional(cardPhotoValidator),
});

/**
 * {@link getActiveLotsHandler} plus, for the returned page only, the bid and
 * watcher counts and lead photo a lot card shows. All three are already public
 * through `getHomeLots`. The bid counts read here are reused by the summaries.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @returns Paginated lot card results
 */
export const getBrowseLotsHandler = async (
  ctx: QueryCtx,
  args: ActiveAuctionsArgs
) => {
  const { lots, ...paging } = await findLots(ctx, args);
  const bidCounts = new Map(
    await Promise.all(
      lots.map(
        async (lot) => [lot._id, await getBidCount(ctx, lot._id)] as const
      )
    )
  );
  const summaries = await toLotSummaries(ctx, lots, bidCounts);
  const page = await Promise.all(
    summaries.map(async (summary, i) => {
      const ref = pickLeadImageRef(lots[i].images);
      const [leadImageUrl, leadImageCard, watchers] = await Promise.all([
        ref ? resolveUrlCached(ctx.storage, ref) : undefined,
        resolveCardPhoto(ctx.storage, lots[i], ref),
        getWatcherCount(ctx, summary._id),
      ]);
      return {
        ...summary,
        bids: bidCounts.get(summary._id) ?? 0,
        watchers,
        leadImageUrl: leadImageUrl ?? undefined,
        ...(leadImageCard && { leadImageCard }),
      };
    })
  );
  return { ...paging, page };
};

/**
 * Query: Get paginated list of active lots with filtering.
 * Args: paginationOpts, search, make, categoryId, minYear, maxYear, minPrice, maxPrice, maxHours, statusFilter, auctionId
 *
 * @returns Paginated lot results
 */
export const getActiveLots = query({
  args: {
    paginationOpts: paginationOptsValidator,
    search: v.optional(v.string()),
    make: v.optional(v.string()),
    categoryId: v.optional(v.string()),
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
    page: v.array(BrowseLotValidator),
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
  handler: getBrowseLotsHandler,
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
 * Returns null if the lot is not found or the caller may not see it (see
 * {@link canViewLot}).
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
  if (!lot || !(await canViewLot(ctx, lot))) return null;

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
