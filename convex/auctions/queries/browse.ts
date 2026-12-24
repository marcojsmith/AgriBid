import { ConvexError, v } from "convex/values";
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
import { pickLeadImageRef } from "../../lib/lotSpecs";
import { cardPhotoValidator, resolveCardPhoto } from "../../lib/photoViews";
import { resolveUrlCached } from "../../image_cache";
import { getBidCount, getWatcherCount } from "../../lib/lotCounters";
import { BROWSE_MAX_ROWS_READ, MAX_RESULTS_CAP } from "../../constants";
import {
  latestOpenCloseTime,
  lotCloseTime,
  scheduledLotCloseTime,
} from "../../lib/lotClose";
import { reserveStateOf } from "../../lib/reserve";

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
  /** "card": only the fields a browse card shows, and no total count. */
  view?: "card";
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
 * A page with nothing on it and nothing after it.
 *
 * @param wantsCount - Whether the caller is sent a total
 * @returns The page
 */
function emptyPage(wantsCount: boolean) {
  const lots: Doc<"lots">[] = [];
  return {
    lots,
    isDone: true,
    continueCursor: "",
    totalCount: wantsCount ? 0 : undefined,
  };
}

/**
 * Whether bidding on a lot of a published sale is open: the sale has started
 * and the lot has not closed.
 *
 * @param lot - The lot
 * @param sales - The published sales
 * @param now - The reference time (ms)
 * @returns True while it is open
 */
function isStillOpen(
  lot: Doc<"lots">,
  sales: ReadonlyMap<Id<"auctions">, Doc<"auctions">>,
  now: number
): boolean {
  const sale = lot.auctionId && sales.get(lot.auctionId);
  return (
    lot.status === "assigned" &&
    sale !== undefined &&
    sale.startTime <= now &&
    now < lotCloseTime(lot, sale)
  );
}

/**
 * The total older app builds are sent. Reads no more than the cap of index
 * rows, so a list it cannot read through counts as "1000+".
 *
 * @param query - The lots of the index, not yet filtered
 * @param query.take - Reads at most that many of them
 * @param isListed - Whether a lot belongs in the list
 * @returns The count, or "1000+"
 */
async function countMatches(
  query: { take: (n: number) => Promise<Doc<"lots">[]> },
  isListed: (lot: Doc<"lots">) => boolean
): Promise<number | string> {
  const lots = await query.take(MAX_RESULTS_CAP + 1);
  return lots.length > MAX_RESULTS_CAP ? "1000+" : lots.filter(isListed).length;
}

/**
 * An "Active" cursor: the database cursor and the start time of its list.
 *
 * @param asOf - When the list started (ms)
 * @param cursor - The database cursor
 * @returns The cursor sent to the client
 */
function writeCursor(asOf: number, cursor: string): string {
  return `@${String(asOf)}:${cursor}`;
}

/**
 * The parts of an "Active" cursor. Any other cursor, such as the offset one a
 * list left open across the deploy holds, is refused, which makes the client
 * start the list again.
 *
 * @param value - The cursor from the client, if there is one
 * @returns Its parts, or null without a cursor
 */
function readCursor(
  value: string | null | undefined
): { asOf: number; cursor: string } | null {
  if (value === null || value === undefined) return null;
  const match = /^@(\d+):(.*)$/s.exec(value);
  if (!match) {
    throw new ConvexError({
      isConvexSystemError: true,
      paginationError: "InvalidCursor",
      message: "InvalidCursor",
    });
  }
  return { asOf: Number(match[1]), cursor: match[2] };
}

/**
 * Whether a lot passes the filter arguments. The database filter of
 * {@link findLots} states the same rules; a test keeps the two in step.
 *
 * @param lot - The lot document to check
 * @param args - Filter arguments to match against
 * @returns True if the lot matches all filter criteria
 */
export function matchesLotFilter(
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
 * Finds the lot documents of one page. Lots of draft sales and lots hidden by
 * reports are never returned, and only public statuses. When `auctionId` is
 * provided, results are scoped to that auction's lots; a missing or draft
 * auction yields an empty page.
 *
 * Without a search term the page comes straight from an index, so every match
 * can be reached and a cursor is a position that lots closing or settling do
 * not move. A page reads a bounded number of rows, and "Active" drops lots
 * that are not open from it, so it may hold fewer lots than asked for, or
 * none, while `isDone` is false.
 *
 * A search returns title matches first, then matches on the rest of
 * `searchText` status by status, as offsets into that list (ADR 0045). Each of
 * those searches looks at no more than 1,024 hits, so "all" runs five.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments including pagination options and filters
 * @returns The page of lot documents, the paging fields and, unless the card
 *   view was asked for, the total count
 */
const findLots = async (ctx: QueryCtx, args: ActiveAuctionsArgs) => {
  const statusFilter = args.statusFilter ?? "active";
  const statuses = statusesForFilter(statusFilter);
  const requiresWindowCheck = statusFilter === "active";
  const { auctionId } = args;
  const wantsCount = args.view !== "card";

  // Draft auctions are never exposed publicly (see getPublishedAuctionHandler);
  // a missing id can only come from a stale URL, so both yield an empty page.
  if (auctionId !== undefined) {
    const auction = await ctx.db.get("auctions", auctionId);
    if (!auction || auction.status === "draft") {
      return emptyPage(wantsCount);
    }
  }

  // Active browsing pages the lots of the sales that had started when the list
  // did. A cursor belongs to its filter, so the filter must not move with the
  // clock: the start time of the list travels in the cursors.
  let openSales: Map<Id<"auctions">, Doc<"auctions">> | null = null;
  let paginationOpts = args.paginationOpts;
  let asOf = Date.now();
  if (requiresWindowCheck && !args.search) {
    const from = readCursor(args.paginationOpts.cursor);
    const to = readCursor(args.paginationOpts.endCursor);
    asOf = from?.asOf ?? to?.asOf ?? asOf;
    paginationOpts = {
      ...args.paginationOpts,
      cursor: from?.cursor ?? null,
      ...(to && { endCursor: to.cursor }),
    };
    const published = await ctx.db
      .query("auctions")
      .withIndex("by_status", (q) => q.eq("status", "published"))
      .collect();
    // Unstarted sales stay out of the database filter, or their lots would fill
    // pages only to be dropped. So does a sale with every lot closed.
    const open = await Promise.all(
      published.map(
        async (sale) =>
          sale.startTime <= asOf &&
          (auctionId === undefined || sale._id === auctionId) &&
          (sale.endTime > asOf || (await latestOpenCloseTime(ctx, sale)) > asOf)
      )
    );
    openSales = new Map(
      published.filter((_sale, i) => open[i]).map((sale) => [sale._id, sale])
    );
    if (openSales.size === 0) return emptyPage(wantsCount);
  }

  // Every draft sale is read, so none can slip past the filter. Should there
  // ever be too many to read, the query fails rather than showing their lots.
  // Not needed beside the open sales, which hold no draft, and leaving it
  // out keeps active cursors valid while an admin prepares a sale.
  const draftSales =
    openSales !== null
      ? []
      : await ctx.db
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
      return lotsQuery.order("desc");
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
      if (args.maxHours !== undefined) {
        expressions.push(f.gt(f.field("operatingHours"), 0));
        expressions.push(f.lte(f.field("operatingHours"), args.maxHours));
      }
      // Convex refuses a cursor once its filter changes, and the first page
      // has no cursor to hold its time. So nothing here follows the clock: a
      // sale changes the filter only as it opens, passes its end and fully
      // ends. Past its end, a sale without a gap has only its extended lots
      // open. A staggered sale stays whole, and its closed lots are dropped
      // from the page until they are settled.
      if (openSales !== null) {
        expressions.push(
          f.or(
            ...[...openSales.values()].map((sale) => {
              const inSale = f.eq(f.field("auctionId"), sale._id);
              return sale.lotCloseGapSeconds === undefined &&
                sale.endTime <= asOf
                ? f.and(inSale, f.gt(f.field("extendedEndTime"), sale.endTime))
                : inSale;
            })
          )
        );
      }

      return f.and(...expressions);
    });
  };

  if (args.search) {
    // For a search we fetch all potentially matching items (up to cap) and
    // filter them manually, so the derived liveness check and accurate
    // totalCount/non-empty pages are preserved when filters are combined.
    const allResults = await getFilteredQuery().take(MAX_RESULTS_CAP + 1);

    // Title matches keep their order and come first; lots matching only on the
    // rest of their search text follow, status by status, so offsets run across
    // all of them. The statuses share one read allowance.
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
    const total = openCount > MAX_RESULTS_CAP ? "1000+" : openCount;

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
      totalCount: wantsCount ? total : undefined,
    };
  }

  // The database filter's rules, for rows read without it.
  const draftIds = new Set(draftSales.map((sale) => sale._id));
  const now = Date.now();
  const isListed = (lot: Doc<"lots">) =>
    lot.hiddenByFlags !== true &&
    statuses.some((status) => status === lot.status) &&
    !(lot.auctionId && draftIds.has(lot.auctionId)) &&
    matchesLotFilter(lot, args) &&
    (openSales === null || isStillOpen(lot, openSales, now));

  const [results, totalCount] = await Promise.all([
    // Bounded, so a filter few lots pass cannot read the whole table: the page
    // comes back short, not done, and the client asks for more.
    getFilteredQuery().paginate({
      ...paginationOpts,
      maximumRowsRead: BROWSE_MAX_ROWS_READ,
    }),
    wantsCount ? countMatches(getBaseQuery(), isListed) : undefined,
  ]);

  const { page, ...paging } = results;
  if (openSales !== null) {
    paging.continueCursor = writeCursor(asOf, paging.continueCursor);
    if (paging.splitCursor) {
      paging.splitCursor = writeCursor(asOf, paging.splitCursor);
    }
  }

  return { ...paging, lots: page.filter(isListed), totalCount };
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

/** A card row: only what the browse card shows. */
export const CardLotValidator = v.object({
  _id: v.id("lots"),
  title: v.string(),
  make: v.string(),
  model: v.string(),
  year: v.number(),
  operatingHours: v.number(),
  location: v.string(),
  lotNumber: v.optional(v.number()),
  startingPrice: v.number(),
  currentPrice: v.number(),
  reserveState: v.union(
    v.literal("none"),
    v.literal("applies"),
    v.literal("met"),
    v.literal("not_met")
  ),
  status: v.string(),
  auctionStartTime: v.optional(v.number()),
  auctionEndTime: v.optional(v.number()),
  auctionStatus: v.optional(
    v.union(v.literal("draft"), v.literal("published"), v.literal("closed"))
  ),
  extendedEndTime: v.optional(v.number()),
  bids: v.number(),
  watchers: v.number(),
  leadImageUrl: v.optional(v.string()),
  leadImageCard: v.optional(cardPhotoValidator),
});

/**
 * What a card shows of a lot beyond its summary: watchers and lead photo.
 *
 * @param ctx - Query context
 * @param lot - The lot
 * @returns The fields
 */
async function cardExtras(ctx: QueryCtx, lot: Doc<"lots">) {
  const ref = pickLeadImageRef(lot.images);
  const [leadImageUrl, leadImageCard, watchers] = await Promise.all([
    ref ? resolveUrlCached(ctx.storage, ref) : undefined,
    resolveCardPhoto(ctx.storage, lot, ref),
    getWatcherCount(ctx, lot._id),
  ]);
  return {
    watchers,
    leadImageUrl: leadImageUrl ?? undefined,
    ...(leadImageCard && { leadImageCard }),
  };
}

/**
 * The card rows of a page, reading each sale once.
 *
 * @param ctx - Query context
 * @param lots - The page's lots
 * @param bidCounts - Their bid counts
 * @returns The rows, in the same order
 */
async function toCardLots(
  ctx: QueryCtx,
  lots: Doc<"lots">[],
  bidCounts: ReadonlyMap<Id<"lots">, number>
) {
  const saleIds = new Set(lots.flatMap((lot) => lot.auctionId ?? []));
  const sales = new Map(
    await Promise.all(
      Array.from(
        saleIds,
        async (id) => [id, await ctx.db.get("auctions", id)] as const
      )
    )
  );
  return await Promise.all(
    lots.map(async (lot) => {
      const sale = lot.auctionId ? sales.get(lot.auctionId) : undefined;
      const bids = bidCounts.get(lot._id) ?? 0;
      return {
        _id: lot._id,
        title: lot.title,
        make: lot.make,
        model: lot.model,
        year: lot.year,
        operatingHours: lot.operatingHours,
        location: lot.location,
        lotNumber: lot.lotNumber,
        startingPrice: lot.startingPrice,
        currentPrice: lot.currentPrice,
        reserveState: reserveStateOf(lot, bids),
        status: lot.status,
        auctionStartTime: sale?.startTime,
        auctionEndTime: sale ? scheduledLotCloseTime(lot, sale) : undefined,
        auctionStatus: sale?.status,
        extendedEndTime: lot.extendedEndTime,
        bids,
        ...(await cardExtras(ctx, lot)),
      };
    })
  );
}

/**
 * {@link getActiveLotsHandler} plus, for the returned page only, the bid and
 * watcher counts and lead photo a lot card shows. All three are already public
 * through `getHomeLots`. The bid counts read here are reused by the summaries.
 * With `view: "card"` the rows hold only what the card shows.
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
  if (args.view === "card") {
    return { ...paging, page: await toCardLots(ctx, lots, bidCounts) };
  }
  const summaries = await toLotSummaries(ctx, lots, bidCounts);
  const page = await Promise.all(
    summaries.map(async (summary, i) => ({
      ...summary,
      bids: bidCounts.get(summary._id) ?? 0,
      ...(await cardExtras(ctx, lots[i])),
    }))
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
    view: v.optional(v.literal("card")),
  },
  returns: v.object({
    page: v.array(v.union(BrowseLotValidator, CardLotValidator)),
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
    totalCount: v.optional(v.union(v.number(), v.string())),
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
