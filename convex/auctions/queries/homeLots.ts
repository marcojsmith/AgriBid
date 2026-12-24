// app/convex/auctions/queries/homeLots.ts
import { ConvexError, v, type ObjectType } from "convex/values";

import { query, type QueryCtx } from "./shared";
import { compareLotsInSale } from "./events";
import { pickLeadImageRef } from "../../lib/lotSpecs";
import { cardPhotoValidator, resolveCardPhoto } from "../../lib/photoViews";
import { resolveUrlCached } from "../../image_cache";
import { topEngagementRows } from "../../lib/engagementRows";
import { isRealMake } from "../../lib/make";
import { getBidCount, getWatcherCount } from "../../lib/lotCounters";
import { provinceValidator } from "../../lib/provinces";
import { reserveStateOf } from "../../lib/reserve";
import {
  HOME_LOTS_DEFAULT_LIMIT,
  HOME_LOTS_MAX_AUCTIONS,
  HOME_LOTS_MAX_LIMIT,
  HOME_LOTS_READ_PER_AUCTION,
  PUBLISHED_AUCTIONS_STATUS_CAP,
} from "../../constants";
import type { Doc, Id } from "../../_generated/dataModel";
import { latestOpenCloseTime, lotCloseTime } from "../../lib/lotClose";

/** Reserve state of a lot, computed on the server (the reserve amount is never sent). */
export const reserveStateValidator = v.union(
  v.literal("none"),
  v.literal("applies"),
  v.literal("met"),
  v.literal("not_met")
);

/** Validator for one lot card on the Home grid. */
export const HomeLotValidator = v.object({
  _id: v.id("lots"),
  title: v.string(),
  make: v.string(),
  model: v.string(),
  year: v.number(),
  operatingHours: v.number(),
  location: v.string(),
  province: v.optional(provinceValidator),
  lotNumber: v.optional(v.number()),
  auctionId: v.id("auctions"),
  startingPrice: v.number(),
  currentPrice: v.number(),
  /**
   * `none` without a reserve; `applies` until the first bid (so the amount's
   * position relative to the opening price is not leaked); then `met` or
   * `not_met`.
   */
  reserveState: reserveStateValidator,
  watchers: v.number(),
  bids: v.number(),
  /** When the lot closes (`lib/lotClose`). */
  effectiveEndTime: v.number(),
  /** When the sale opens (`auction.startTime`). */
  opensAt: v.number(),
  leadImageUrl: v.optional(v.string()),
  leadImageCard: v.optional(cardPhotoValidator),
});

/** Validator for the `getHomeLots` result. */
export const HomeLotsResultValidator = v.object({
  /** Lots left after the filters (a lower bound when the sales were capped). */
  matched: v.number(),
  lots: v.array(HomeLotValidator),
});

/** Validator for the `getHomeFacets` result. */
export const HomeFacetsResultValidator = v.object({
  /** Buyer-visible open lots read across the sales. */
  total: v.number(),
  /** True when a sale held more lots than were read (counts are lower bounds). */
  capped: v.boolean(),
  categories: v.array(
    v.object({
      categoryId: v.id("equipmentCategories"),
      name: v.string(),
      count: v.number(),
    })
  ),
  makes: v.array(v.object({ make: v.string(), count: v.number() })),
  /** Lowest and highest current price of the lots (null when none). */
  priceRange: v.union(v.null(), v.object({ min: v.number(), max: v.number() })),
});

/** Arguments of `getHomeLots`. */
const homeLotsArgs = {
  auctionIds: v.array(v.id("auctions")),
  categoryId: v.optional(v.id("equipmentCategories")),
  make: v.optional(v.string()),
  minPrice: v.optional(v.number()),
  maxPrice: v.optional(v.number()),
  limit: v.optional(v.number()),
};

type HomeLotsArgs = ObjectType<typeof homeLotsArgs>;

/** Arguments of `getHomeShowcase`. */
const homeShowcaseArgs = {
  /** The sales to read; without it the server picks them. */
  auctionIds: v.optional(v.array(v.id("auctions"))),
  limit: v.optional(v.number()),
};

/** Validator for the `getHomeShowcase` result. */
export const HomeShowcaseResultValidator = v.object({
  /** The sales the open lots came from. */
  saleIds: v.array(v.id("auctions")),
  /** The open lots, as in `getHomeLots`. */
  lots: v.array(HomeLotValidator),
  categories: HomeFacetsResultValidator.fields.categories,
  /** The most engaged open lot of those sales, or null when none is ranked. */
  featured: v.union(v.null(), HomeLotValidator),
});

interface Candidate {
  lot: Doc<"lots">;
  effectiveEndTime: number;
  opensAt: number;
}

/**
 * Whether a lot passes the grid filters (category, make, price range).
 *
 * @param lot - The lot.
 * @param args - The filters.
 * @returns True when every given filter matches.
 */
export function passes(
  lot: Doc<"lots">,
  args: Pick<HomeLotsArgs, "categoryId" | "make" | "minPrice" | "maxPrice">
): boolean {
  if (args.categoryId !== undefined && lot.categoryId !== args.categoryId) {
    return false;
  }
  if (args.make !== undefined && lot.make !== args.make) return false;
  if (args.minPrice !== undefined && lot.currentPrice < args.minPrice) {
    return false;
  }
  if (args.maxPrice !== undefined && lot.currentPrice > args.maxPrice) {
    return false;
  }
  return true;
}

export { isRealMake, reserveStateOf };

/**
 * Counts values and returns them largest first (ties alphabetical). Blank
 * values are skipped (imported lots with an unknown make have none).
 *
 * @param values - The values to count.
 * @returns `[value, count]` pairs.
 */
export function tally(values: readonly string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (value.trim() === "") continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  );
}

/**
 * Reads the buyer-visible lots still open in one published sale: one
 * `by_status_auctionId` read of at most {@link HOME_LOTS_READ_PER_AUCTION}+1
 * `assigned` lots. Hidden lots are dropped, and so are lots whose own close time
 * has passed in a sale that has started (a sale stays live while one lot is
 * soft-close extended, but its other lots are over).
 *
 * @param ctx - Query context.
 * @param auction - The published sale.
 * @param now - Current time (ms).
 * @returns The open lots with their close time, and whether the sale was capped.
 */
async function readSaleLots(
  ctx: QueryCtx,
  auction: Doc<"auctions">,
  now: number
) {
  const rows = await ctx.db
    .query("lots")
    .withIndex("by_status_auctionId", (q) =>
      q.eq("status", "assigned").eq("auctionId", auction._id)
    )
    .take(HOME_LOTS_READ_PER_AUCTION + 1);
  const started = auction.startTime <= now;
  const candidates: Candidate[] = rows
    .slice(0, HOME_LOTS_READ_PER_AUCTION)
    .filter((lot) => lot.hiddenByFlags !== true)
    .map((lot) => ({
      lot,
      effectiveEndTime: lotCloseTime(lot, auction),
      opensAt: auction.startTime,
    }))
    .filter(({ effectiveEndTime }) => !started || effectiveEndTime > now);
  return { candidates, capped: rows.length > HOME_LOTS_READ_PER_AUCTION };
}

/**
 * Reads the open lots of the given sales.
 *
 * At most {@link HOME_LOTS_MAX_AUCTIONS} ids are accepted (more throws; repeats
 * are ignored). Per sale: one `get` (draft and closed sales are skipped) and
 * {@link readSaleLots}.
 *
 * @param ctx - Query context.
 * @param auctionIds - The sales to read.
 * @returns The open lots, and whether any sale was capped.
 */
async function loadOpenLots(ctx: QueryCtx, auctionIds: Id<"auctions">[]) {
  if (auctionIds.length > HOME_LOTS_MAX_AUCTIONS) {
    throw new ConvexError(
      `At most ${String(HOME_LOTS_MAX_AUCTIONS)} auctions per request`
    );
  }
  const now = Date.now();
  const perAuction = await Promise.all(
    [...new Set(auctionIds)].map(async (auctionId) => {
      const auction = await ctx.db.get("auctions", auctionId);
      return auction?.status === "published"
        ? await readSaleLots(ctx, auction, now)
        : { candidates: [], capped: false };
    })
  );
  return {
    candidates: perAuction.flatMap((entry) => entry.candidates),
    capped: perAuction.some((entry) => entry.capped),
  };
}

/**
 * Counts the lots per active category, largest first.
 *
 * @param ctx - Query context.
 * @param candidates - The open lots.
 * @returns One entry per active category with a lot.
 */
async function countCategories(ctx: QueryCtx, candidates: Candidate[]) {
  const categoryNames = new Map<Id<"equipmentCategories">, string>();
  const categoryIds = [
    ...new Set(
      candidates.flatMap(({ lot }) => (lot.categoryId ? [lot.categoryId] : []))
    ),
  ];
  await Promise.all(
    categoryIds.map(async (id) => {
      const category = await ctx.db.get("equipmentCategories", id);
      if (category?.isActive === true) categoryNames.set(id, category.name);
    })
  );

  return tally(
    candidates.flatMap(({ lot }) =>
      lot.categoryId && categoryNames.has(lot.categoryId)
        ? [lot.categoryId]
        : []
    )
  ).map(([categoryId, count]) => ({
    categoryId: categoryId as Id<"equipmentCategories">,
    name: categoryNames.get(categoryId as Id<"equipmentCategories">) ?? "",
    count,
  }));
}

/**
 * Filter chip data for Home: lot total, category and make counts and the price
 * range of the open lots of the given sales. Separate from the grid so picking
 * a chip re-runs only {@link getHomeLotsHandler}. See {@link loadOpenLots} for
 * the reads and caps.
 *
 * @param ctx - Query context.
 * @param args - Handler arguments.
 * @param args.auctionIds - The sales to describe.
 * @returns The facets.
 */
export const getHomeFacetsHandler = async (
  ctx: QueryCtx,
  args: { auctionIds: Id<"auctions">[] }
) => {
  const { candidates, capped } = await loadOpenLots(ctx, args.auctionIds);

  const categories = await countCategories(ctx, candidates);
  const prices = candidates.map(({ lot }) => lot.currentPrice);
  return {
    total: candidates.length,
    capped,
    categories,
    makes: tally(candidates.map(({ lot }) => lot.make).filter(isRealMake)).map(
      ([make, count]) => ({ make, count })
    ),
    priceRange: prices.length
      ? { min: Math.min(...prices), max: Math.max(...prices) }
      : null,
  };
};

/**
 * Turns an open lot into its Home card: an image resolve and two counter reads.
 *
 * @param ctx - Query context.
 * @param candidate - The open lot.
 * @returns The card.
 */
async function toHomeLot(ctx: QueryCtx, candidate: Candidate) {
  const { lot, effectiveEndTime, opensAt } = candidate;
  const ref = pickLeadImageRef(lot.images);
  const [leadImageUrl, leadImageCard, watchers, bids] = await Promise.all([
    ref ? resolveUrlCached(ctx.storage, ref) : undefined,
    resolveCardPhoto(ctx.storage, lot, ref),
    getWatcherCount(ctx, lot._id),
    getBidCount(ctx, lot._id),
  ]);
  const reserveState = reserveStateOf(lot, bids);
  return {
    _id: lot._id,
    title: lot.title,
    make: lot.make,
    model: lot.model,
    year: lot.year,
    operatingHours: lot.operatingHours,
    location: lot.location,
    province: lot.province,
    lotNumber: lot.lotNumber,
    // Assigned lots always carry an auctionId (index equality above).
    auctionId: lot.auctionId as Id<"auctions">,
    startingPrice: lot.startingPrice,
    currentPrice: lot.currentPrice,
    reserveState,
    watchers,
    bids,
    effectiveEndTime,
    opensAt,
    leadImageUrl: leadImageUrl ?? undefined,
    ...(leadImageCard && { leadImageCard }),
  };
}

/**
 * The first `limit` open lots that pass the filters, by their own close time
 * then lot number. `limit` is clamped to 1..{@link HOME_LOTS_MAX_LIMIT}.
 *
 * @param ctx - Query context.
 * @param candidates - The open lots.
 * @param args - The filters and limit.
 * @returns The number of matching lots and their cards.
 */
async function gridLots(
  ctx: QueryCtx,
  candidates: Candidate[],
  args: Omit<HomeLotsArgs, "auctionIds">
) {
  const limit = Math.max(
    1,
    Math.min(
      Math.floor(args.limit ?? HOME_LOTS_DEFAULT_LIMIT) || 1,
      HOME_LOTS_MAX_LIMIT
    )
  );
  const matched = candidates
    .filter(({ lot }) => passes(lot, args))
    .sort(
      (a, b) =>
        a.effectiveEndTime - b.effectiveEndTime ||
        compareLotsInSale(a.lot, b.lot)
    );
  const lots = await Promise.all(
    matched.slice(0, limit).map((candidate) => toHomeLot(ctx, candidate))
  );
  return { matched: matched.length, lots };
}

/**
 * The Home grid: the open lots of the given sales that pass the filters, as
 * {@link gridLots} orders them. Only the returned lots cost an image resolve
 * and two counter reads. See {@link loadOpenLots} for the other reads.
 *
 * @param ctx - Query context.
 * @param args - Handler arguments.
 * @returns The number of matching lots and the grid lots.
 */
export const getHomeLotsHandler = async (ctx: QueryCtx, args: HomeLotsArgs) => {
  const { candidates } = await loadOpenLots(ctx, args.auctionIds);
  return await gridLots(ctx, candidates, args);
};

/**
 * Reads the open lots of the sales Home draws from, picking the sales as the
 * page does (`pickHomeSales`): live ones by close time, else upcoming ones by
 * opening, ties to the newest opening, and a sale with nothing open passed
 * over. A started sale counts as live while it has an open lot, so an extended
 * lot keeps it in past its scheduled end. The page compares the result's
 * `saleIds` with its own pick and asks again with its ids when they differ.
 *
 * @param ctx - Query context.
 * @returns The open lots of at most {@link HOME_LOTS_MAX_AUCTIONS} sales.
 */
async function loadPickedLots(ctx: QueryCtx): Promise<Candidate[]> {
  const now = Date.now();
  const published = await ctx.db
    .query("auctions")
    .withIndex("by_status", (q) => q.eq("status", "published"))
    .order("desc")
    .take(PUBLISHED_AUCTIONS_STATUS_CAP);
  // The sorts below are stable, so this order settles their ties.
  const newest = published.sort((a, b) => b.startTime - a.startTime);
  // The page sorts live sales by their last close, which a gap moves.
  const started = await Promise.all(
    newest
      .filter((sale) => sale.startTime <= now)
      .map(async (sale) => ({
        sale,
        closesAt:
          sale.lotCloseGapSeconds === undefined
            ? sale.endTime
            : await latestOpenCloseTime(ctx, sale),
      }))
  );
  const live = started
    .sort((a, b) => a.closesAt - b.closesAt)
    .map((entry) => entry.sale);
  const upcoming = newest
    .filter((sale) => sale.startTime > now)
    .sort((a, b) => a.startTime - b.startTime);

  for (const sales of [live, upcoming]) {
    const picked: Candidate[][] = [];
    for (const sale of sales) {
      const { candidates } = await readSaleLots(ctx, sale, now);
      if (candidates.length > 0) picked.push(candidates);
      if (picked.length === HOME_LOTS_MAX_AUCTIONS) break;
    }
    if (picked.length > 0) return picked.flat();
  }
  return [];
}

/**
 * Everything Home shows of open lots, in one query: the grid, the category
 * counts and the most engaged lot, reading the open lots once. It can be asked
 * without sale ids, at the same time as the sales themselves.
 *
 * @param ctx - Query context.
 * @param args - Handler arguments.
 * @param args.auctionIds - The sales to read, else {@link loadPickedLots}'s.
 * @param args.limit - Grid size.
 * @returns The sales read, the grid, the categories and the featured lot.
 */
export const getHomeShowcaseHandler = async (
  ctx: QueryCtx,
  args: ObjectType<typeof homeShowcaseArgs>
) => {
  const candidates = args.auctionIds
    ? (await loadOpenLots(ctx, args.auctionIds)).candidates
    : await loadPickedLots(ctx);
  const saleIds = [
    ...new Set(candidates.map(({ lot }) => lot.auctionId as Id<"auctions">)),
  ];
  const open = new Map(candidates.map((entry) => [entry.lot._id, entry]));
  const [{ lots }, categories, rows] = await Promise.all([
    gridLots(ctx, candidates, { limit: args.limit }),
    countCategories(ctx, candidates),
    topEngagementRows(ctx, saleIds),
  ]);
  // A ranked lot may have closed, left the sale or been hidden since.
  const top = rows
    .map((row) => {
      const entry = open.get(row.lotId);
      return entry?.lot.auctionId === row.auctionId ? entry : undefined;
    })
    .find((entry) => entry !== undefined);
  return {
    saleIds,
    lots,
    categories,
    featured: top ? await toHomeLot(ctx, top) : null,
  };
};

/**
 * Public query behind Home's open lots. See {@link getHomeShowcaseHandler}.
 */
export const getHomeShowcase = query({
  args: homeShowcaseArgs,
  returns: HomeShowcaseResultValidator,
  handler: getHomeShowcaseHandler,
});

/**
 * The Home grid on its own. See {@link getHomeLotsHandler}. Home now uses
 * `getHomeShowcase`; this and `getHomeFacets` are kept for clients loaded
 * before it.
 */
export const getHomeLots = query({
  args: homeLotsArgs,
  returns: HomeLotsResultValidator,
  handler: getHomeLotsHandler,
});

/**
 * The Home filter chip data on its own. See {@link getHomeFacetsHandler}.
 */
export const getHomeFacets = query({
  args: { auctionIds: v.array(v.id("auctions")) },
  returns: HomeFacetsResultValidator,
  handler: getHomeFacetsHandler,
});
