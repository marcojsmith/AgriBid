/**
 * My listings (`/dashboard/listings`): the seller's own lots, grouped by what
 * the seller must do or know (mylistings-r1, locked 2026-11-29).
 *
 * Every read is scoped to the caller's lots through an index and bounded: a
 * list reads at most `limit + 1` lots per status, counts stop at
 * {@link COUNT_CAP} per status, and search reads at most {@link SEARCH_CAP}
 * hits per status. No query collects a growing table or scans with `.filter`.
 *
 * Rows never carry the buyer's identity or the collection address; the
 * sold-lot detail lives in `sellerSales.ts`.
 */

import { v, type Infer } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { getMinPhotosPerLot } from "./admin/platformSettings";
import { countUpTo } from "./admin_utils";
import { resolveImageUrls } from "./auctions/helpers";
import { getAuthWithProfile } from "./lib/auth";
import { getBidCount, getWatcherCount } from "./lib/lotCounters";
import { collectImageRefs } from "./lib/lotSpecs";
import { reserveStateOf } from "./lib/reserve";
import { isReopenableRejectedLot } from "./lots/mutations/helpers";

/** Lot statuses, in the order My listings shows them ("needs attention"). */
export const STATUS_ORDER = [
  "under_consideration",
  "rejected",
  "draft",
  "assigned",
  "pending_review",
  "approved",
  "sold",
  "unsold",
] as const;

/** A stored lot status. */
export type LotStatus = (typeof STATUS_ORDER)[number];

/** The four filters at the top of the page. */
export const filterValidator = v.union(
  v.literal("all"),
  v.literal("todo"),
  v.literal("progress"),
  v.literal("closed")
);
/** A filter id. */
export type ListingFilter = Infer<typeof filterValidator>;

/** The sort choices offered once a seller has more than 12 lots. */
export const sortValidator = v.union(
  v.literal("attention"),
  v.literal("newest"),
  v.literal("oldest")
);
/** A sort id. */
export type ListingSort = Infer<typeof sortValidator>;

/**
 * Which statuses a filter shows, in group order.
 *
 * @param filter - The filter
 * @returns Its statuses
 */
export function statusesFor(filter: ListingFilter): readonly LotStatus[] {
  switch (filter) {
    case "todo":
      return ["under_consideration", "rejected", "draft"];
    case "progress":
      return ["assigned", "pending_review", "approved"];
    case "closed":
      return ["sold", "unsold"];
    case "all":
      return STATUS_ORDER;
  }
}

/**
 * A lot's first photo: the front shot, else the first other photo.
 *
 * @param images - Resolved image URLs (`resolveImageUrls`)
 * @param images.front - The front shot, if any
 * @param images.additional - Other photos
 * @returns The URL, or null
 */
export function firstPhoto(images: {
  front?: string;
  additional: string[];
}): string | null {
  if (images.front) return images.front;
  return images.additional.length > 0 ? images.additional[0] : null;
}

/** Counts stop here per status (a dealer with 1000+ lots sees "1000+"). */
export const COUNT_CAP = 1000;
/** The most rows one list read returns ("Show more" asks for more). */
export const MAX_LIMIT = 200;
/** Search reads at most this many hits. */
export const SEARCH_CAP = 50;
/** Under-consideration lots read to sort them by deadline. */
const DECISION_READ_CAP = 100;

const statusValidator = v.union(
  v.literal("draft"),
  v.literal("pending_review"),
  v.literal("approved"),
  v.literal("assigned"),
  v.literal("under_consideration"),
  v.literal("sold"),
  v.literal("unsold"),
  v.literal("rejected")
);

/** One row of My listings, owner only. */
export const MyLotRowValidator = v.object({
  lotId: v.id("lots"),
  title: v.string(),
  status: statusValidator,
  /** First photo, or null. */
  photo: v.union(v.string(), v.null()),
  lotNumber: v.optional(v.number()),
  /** The sale the lot is (or was) in. */
  auctionTitle: v.optional(v.string()),
  auctionStatus: v.optional(
    v.union(v.literal("draft"), v.literal("published"), v.literal("closed"))
  ),
  /** When the sale opens (ms). */
  opensAt: v.optional(v.number()),
  /** When bidding on this lot closes (ms), including a soft-close extension. */
  closesAt: v.optional(v.number()),
  currentPrice: v.number(),
  startingPrice: v.number(),
  /** The seller's own reserve (0 = no reserve). */
  reservePrice: v.number(),
  reserveState: v.union(
    v.literal("none"),
    v.literal("applies"),
    v.literal("met"),
    v.literal("not_met")
  ),
  bidCount: v.number(),
  /** Read for lots in a sale only (0 otherwise). */
  watcherCount: v.number(),
  considerationDeadline: v.optional(v.number()),
  rejectionReason: v.optional(v.string()),
  canResubmit: v.boolean(),
  photoCount: v.number(),
  /** Last seller save; unset on older drafts. */
  savedAt: v.optional(v.number()),
  /** Sold lots: the buyer's payment ("none" for sales with no record). */
  payment: v.optional(
    v.object({
      status: v.union(
        v.literal("awaiting"),
        v.literal("paid_claimed"),
        v.literal("confirmed"),
        v.literal("none")
      ),
      collectionAt: v.optional(v.number()),
    })
  ),
});
/** One My listings row. */
export type MyLotRow = Infer<typeof MyLotRowValidator>;

/**
 * The caller's ids (profile user id and auth user id), or null when signed
 * out. Lots store the seller under the profile user id; checks accept both.
 *
 * @param ctx - Query context
 * @returns The ids, primary first
 */
export async function sellerIdsOf(ctx: QueryCtx): Promise<string[] | null> {
  const auth = await getAuthWithProfile(ctx);
  if (!auth) return null;
  return [auth.userId, auth.authUser._id];
}

/**
 * The bounded count of a seller's lots in one status.
 *
 * @param ctx - Query context
 * @param sellerId - The seller
 * @param status - The status
 * @returns The count and whether it hit {@link COUNT_CAP}
 */
async function countStatus(ctx: QueryCtx, sellerId: string, status: LotStatus) {
  return await countUpTo(
    ctx.db
      .query("lots")
      .withIndex("by_seller_status", (q) =>
        q.eq("sellerId", sellerId).eq("status", status)
      ),
    COUNT_CAP
  );
}

/**
 * Builds the rows for a set of lots: one read per distinct sale, plus the
 * counters, first photo and (for sold lots) the payment of each lot.
 *
 * @param ctx - Query context
 * @param lots - The seller's lots, already ordered
 * @returns The rows, same order
 */
export async function toMyLotRows(
  ctx: QueryCtx,
  lots: Doc<"lots">[]
): Promise<MyLotRow[]> {
  const auctionIds = [
    ...new Set(lots.flatMap((lot) => (lot.auctionId ? [lot.auctionId] : []))),
  ];
  const auctionDocs = await Promise.all(
    auctionIds.map((id) => ctx.db.get("auctions", id))
  );
  const auctions = new Map<Id<"auctions">, Doc<"auctions">>();
  auctionDocs.forEach((doc) => {
    if (doc) auctions.set(doc._id, doc);
  });

  return await Promise.all(
    lots.map(async (lot): Promise<MyLotRow> => {
      const auction = lot.auctionId ? auctions.get(lot.auctionId) : undefined;
      const inSale = lot.status === "assigned";
      const [images, bidCount, watcherCount, payment] = await Promise.all([
        resolveImageUrls(ctx.storage, lot.images, { limit: 1 }),
        getBidCount(ctx, lot._id),
        inSale ? getWatcherCount(ctx, lot._id) : Promise.resolve(0),
        lot.status === "sold"
          ? ctx.db
              .query("lotPayments")
              .withIndex("by_lotId", (q) => q.eq("lotId", lot._id))
              .first()
          : Promise.resolve(null),
      ]);
      return {
        lotId: lot._id,
        title: lot.title,
        status: lot.status,
        photo: firstPhoto(images),
        ...(lot.lotNumber !== undefined && { lotNumber: lot.lotNumber }),
        ...(auction && {
          auctionTitle: auction.title,
          auctionStatus: auction.status,
          opensAt: auction.startTime,
          closesAt: lot.extendedEndTime ?? auction.endTime,
        }),
        currentPrice: lot.currentPrice,
        startingPrice: lot.startingPrice,
        reservePrice: lot.reservePrice,
        reserveState: reserveStateOf(lot, bidCount),
        bidCount,
        watcherCount,
        ...(lot.considerationDeadline !== undefined && {
          considerationDeadline: lot.considerationDeadline,
        }),
        ...(lot.rejectionReason !== undefined && {
          rejectionReason: lot.rejectionReason,
        }),
        canResubmit: isReopenableRejectedLot(lot),
        photoCount: new Set(collectImageRefs(lot.images)).size,
        ...(lot.updatedAt !== undefined && { savedAt: lot.updatedAt }),
        ...(lot.status === "sold" && {
          payment: payment
            ? {
                status: payment.status,
                ...(payment.collectionAt !== undefined && {
                  collectionAt: payment.collectionAt,
                }),
              }
            : { status: "none" as const },
        }),
      };
    })
  );
}

/**
 * Reads up to `n` of a seller's lots in one status, in the order the
 * "needs attention" sort shows them: decisions by deadline, drafts by last
 * save, lots in a sale by closing time, the rest newest first.
 *
 * @param ctx - Query context
 * @param sellerId - The seller
 * @param status - The status
 * @param n - How many to read
 * @returns The lots
 */
async function readAttention(
  ctx: QueryCtx,
  sellerId: string,
  status: LotStatus,
  n: number
): Promise<Doc<"lots">[]> {
  if (status === "draft") {
    return await ctx.db
      .query("lots")
      .withIndex("by_sellerId_and_status_and_updatedAt", (q) =>
        q.eq("sellerId", sellerId).eq("status", "draft")
      )
      .order("desc")
      .take(n);
  }
  const byStatus = ctx.db
    .query("lots")
    .withIndex("by_seller_status", (q) =>
      q.eq("sellerId", sellerId).eq("status", status)
    )
    .order("desc");
  if (status === "under_consideration") {
    // Few lots wait on a decision at once: read them all (bounded) so the
    // earliest deadline really is first.
    const lots = await byStatus.take(Math.max(n, DECISION_READ_CAP));
    return lots
      .sort(
        (a, b) =>
          (a.considerationDeadline ?? Infinity) -
          (b.considerationDeadline ?? Infinity)
      )
      .slice(0, n);
  }
  return await byStatus.take(n);
}

/**
 * Orders rows by group, keeping each group's own order.
 *
 * @param lots - Lots in any order
 * @returns The lots ordered by {@link STATUS_ORDER}
 */
function byGroup(lots: Doc<"lots">[]): Doc<"lots">[] {
  const rank = (lot: Doc<"lots">) => STATUS_ORDER.indexOf(lot.status);
  return lots
    .map((lot, index) => ({ lot, index }))
    .sort((a, b) => rank(a.lot) - rank(b.lot) || a.index - b.index)
    .map(({ lot }) => lot);
}

/**
 * Up to `limit + 1` of the seller's lots for a filter and sort (the extra one
 * tells the page there are more).
 *
 * @param ctx - Query context
 * @param sellerId - The seller
 * @param statuses - The filter's statuses, in group order
 * @param sort - The sort
 * @param limit - Rows wanted
 * @returns The lots, ordered
 */
async function readFiltered(
  ctx: QueryCtx,
  sellerId: string,
  statuses: readonly LotStatus[],
  sort: ListingSort,
  limit: number
): Promise<Doc<"lots">[]> {
  const want = limit + 1;
  if (sort === "attention") {
    const lots: Doc<"lots">[] = [];
    for (const status of statuses) {
      if (lots.length >= want) break;
      lots.push(
        ...(await readAttention(ctx, sellerId, status, want - lots.length))
      );
    }
    return lots;
  }
  const order = sort === "newest" ? "desc" : "asc";
  if (statuses.length === STATUS_ORDER.length) {
    return await ctx.db
      .query("lots")
      .withIndex("by_seller", (q) => q.eq("sellerId", sellerId))
      .order(order)
      .take(want);
  }
  const perStatus = await Promise.all(
    statuses.map((status) =>
      ctx.db
        .query("lots")
        .withIndex("by_seller_status", (q) =>
          q.eq("sellerId", sellerId).eq("status", status)
        )
        .order(order)
        .take(want)
    )
  );
  const sign = order === "desc" ? -1 : 1;
  return perStatus
    .flat()
    .sort((a, b) => sign * (a._creationTime - b._creationTime))
    .slice(0, want);
}

/**
 * Search hits among the seller's lots in the filter's statuses: a whole number
 * also matches lot numbers (numbers repeat across sales, so every match is
 * kept), and any text matches titles. The status is part of each index read,
 * so lots outside the tab never use up the cap: at most {@link SEARCH_CAP}
 * hits per status (one read for All), relevance order within a status.
 *
 * @param ctx - Query context
 * @param sellerId - The seller
 * @param text - The trimmed search text
 * @param statuses - The filter's statuses
 * @returns The matching lots, de-duplicated
 */
async function readSearch(
  ctx: QueryCtx,
  sellerId: string,
  text: string,
  statuses: readonly LotStatus[]
): Promise<Doc<"lots">[]> {
  const digits = /^#?\s*(\d{1,6})$/.exec(text)?.[1];
  const everyStatus = statuses.length === STATUS_ORDER.length;
  const byNumber =
    digits === undefined
      ? []
      : (
          await Promise.all(
            statuses.map((status) =>
              ctx.db
                .query("lots")
                .withIndex("by_sellerId_and_lotNumber_and_status", (q) =>
                  q
                    .eq("sellerId", sellerId)
                    .eq("lotNumber", Number(digits))
                    .eq("status", status)
                )
                .take(SEARCH_CAP)
            )
          )
        ).flat();
  const byTitle = everyStatus
    ? await ctx.db
        .query("lots")
        .withSearchIndex("search_title_by_seller", (q) =>
          q.search("title", text).eq("sellerId", sellerId)
        )
        .take(SEARCH_CAP)
    : (
        await Promise.all(
          statuses.map((status) =>
            ctx.db
              .query("lots")
              .withSearchIndex("search_title_by_seller", (q) =>
                q
                  .search("title", text)
                  .eq("sellerId", sellerId)
                  .eq("status", status)
              )
              .take(SEARCH_CAP)
          )
        )
      ).flat();
  const seen = new Set<string>();
  return [...byNumber, ...byTitle].filter((lot) => {
    if (seen.has(lot._id)) return false;
    seen.add(lot._id);
    return true;
  });
}

/**
 * The caller's lots for one filter, sorted and optionally searched, with a
 * growing `limit` for "Show more" (the event page pattern). Empty for a
 * signed-out caller.
 */
export const listMyLots = query({
  args: {
    filter: filterValidator,
    sort: v.optional(sortValidator),
    search: v.optional(v.string()),
    limit: v.number(),
  },
  returns: v.object({
    rows: v.array(MyLotRowValidator),
    /** True when more rows exist past `limit`. */
    hasMore: v.boolean(),
    /**
     * True when there are more rows but `limit` is already {@link MAX_LIMIT}:
     * "Show more" can't help, so the page asks for a search or filter.
     */
    limitReached: v.boolean(),
    /** The admin's photo minimum ("2 of 8 photos"). */
    minPhotos: v.number(),
  }),
  handler: async (ctx, args) => {
    const minPhotos = await getMinPhotosPerLot(ctx);
    const ids = await sellerIdsOf(ctx);
    if (!ids) {
      return { rows: [], hasMore: false, limitReached: false, minPhotos };
    }
    const sellerId = ids[0];
    const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(args.limit)));
    const statuses = statusesFor(args.filter);
    const sort = args.sort ?? "attention";
    const text = (args.search ?? "").trim().slice(0, 100);

    let lots: Doc<"lots">[];
    if (text !== "") {
      const hits = await readSearch(ctx, sellerId, text, statuses);
      lots =
        sort === "attention"
          ? byGroup(hits)
          : hits.sort(
              (a, b) =>
                (sort === "newest" ? -1 : 1) *
                (a._creationTime - b._creationTime)
            );
    } else {
      lots = await readFiltered(ctx, sellerId, statuses, sort, limit);
    }
    const rows = await toMyLotRows(ctx, lots.slice(0, limit));
    const hasMore = lots.length > limit;
    return {
      rows,
      hasMore,
      limitReached: hasMore && limit >= MAX_LIMIT,
      minPhotos,
    };
  },
});

/** Counts per filter, each status capped at {@link COUNT_CAP}. */
const CountsValidator = v.object({
  all: v.number(),
  todo: v.number(),
  progress: v.number(),
  closed: v.number(),
  /** True when any status hit the cap (show "1000+"). */
  capped: v.boolean(),
});

/**
 * The caller's lot counts for the four filters. Zeros when signed out.
 */
export const getMyListingCounts = query({
  args: {},
  returns: CountsValidator,
  handler: async (ctx) => {
    const zero = { all: 0, todo: 0, progress: 0, closed: 0, capped: false };
    const ids = await sellerIdsOf(ctx);
    if (!ids) return zero;
    const sellerId = ids[0];
    const counts = await Promise.all(
      STATUS_ORDER.map(
        async (status) =>
          [status, await countStatus(ctx, sellerId, status)] as const
      )
    );
    const byStatus = new Map(
      counts.map(([status, result]) => [status, result.count])
    );
    const sum = (filter: ListingFilter) =>
      statusesFor(filter).reduce(
        (total, status) => total + (byStatus.get(status) ?? 0),
        0
      );
    return {
      all: sum("all"),
      todo: sum("todo"),
      progress: sum("progress"),
      closed: sum("closed"),
      capped: counts.some(([, result]) => result.capped),
    };
  },
});

/**
 * One of the caller's lots as a My listings row (the Review top bid page).
 * Null when it is not the caller's lot or does not exist.
 */
export const getMyLot = query({
  args: { lotId: v.id("lots") },
  returns: v.union(MyLotRowValidator, v.null()),
  handler: async (ctx, args) => {
    const ids = await sellerIdsOf(ctx);
    if (!ids) return null;
    const lot = await ctx.db.get("lots", args.lotId);
    if (!lot || !ids.includes(lot.sellerId)) return null;
    const [row] = await toMyLotRows(ctx, [lot]);
    return row;
  },
});
