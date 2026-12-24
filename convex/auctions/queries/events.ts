// app/convex/auctions/queries/events.ts
import { v } from "convex/values";
import type { PaginationOptions } from "convex/server";

import { query, paginationOptsValidator, type QueryCtx } from "./shared";
import { OwnerLotSummaryValidator, toOwnerLotSummaries } from "../helpers";
import { requireAdmin } from "../../lib/auth";
import { publicCatalogueSaleCopy } from "../../lib/catalogueSaleCopy";
import {
  SALE_VISIBLE_STATUSES,
  getAuctionLotCount,
} from "../../lib/lotCounters";
import { parseOffsetCursor } from "../../lib/pagination";
import { resolveUrlCached } from "../../image_cache";
import { pickLeadImageRef } from "../../lib/lotSpecs";
import {
  cardPhotoValidator,
  resolveCardPhoto,
  type CardPhoto,
} from "../../lib/photoViews";
import { countQuery } from "../../admin_utils";
import {
  ADMIN_COLLECTION_CAP,
  AUCTION_SUMMARY_IMAGE_COUNT,
  AUCTION_SUMMARY_LOT_CAP,
  PUBLISHED_AUCTIONS_MAX_PAGE_SIZE,
  PUBLISHED_AUCTIONS_STATUS_CAP,
} from "../../constants";
import type { Doc, Id } from "../../_generated/dataModel";
import {
  incrementTableValidator,
  type IncrementTable,
} from "../../lib/increment";
import {
  lastScheduledCloseTime,
  latestOpenCloseTime,
} from "../../lib/lotClose";

/**
 * Validator for an auction (scheduled sale container) with a resolved banner
 * image URL, as admins see it.
 */
export const AuctionValidator = v.object({
  _id: v.id("auctions"),
  _creationTime: v.number(),
  title: v.string(),
  description: v.optional(v.string()),
  bannerImageUrl: v.optional(v.string()),
  startTime: v.number(),
  endTime: v.number(),
  status: v.union(
    v.literal("draft"),
    v.literal("published"),
    v.literal("closed")
  ),
  defaultBuyerPremiumPct: v.optional(v.number()),
  defaultSellerCommissionPct: v.optional(v.number()),
  incrementTable: v.optional(incrementTableValidator),
  lotCloseGapSeconds: v.optional(v.number()),
  createdBy: v.string(),
  createdAt: v.number(),
  updatedAt: v.number(),
  lotCount: v.number(),
});

/**
 * An auction as the public sees it: no creator, seller commission, increment
 * table or closing gap.
 */
const PublicAuctionValidator = AuctionValidator.omit(
  "createdBy",
  "defaultSellerCommissionPct",
  "incrementTable",
  "lotCloseGapSeconds"
);

/**
 * Public header of one sale for the event page: only what buyers see, plus the
 * end including staggered closes and soft-close extensions (the page derives
 * live/upcoming/closed from it, since a cached query cannot track time). No
 * creator or fee fields.
 */
export const AuctionDetailValidator = v.object({
  _id: v.id("auctions"),
  title: v.string(),
  description: v.optional(v.string()),
  bannerImageUrl: v.optional(v.string()),
  startTime: v.number(),
  endTime: v.number(),
  status: v.union(
    v.literal("draft"),
    v.literal("published"),
    v.literal("closed")
  ),
  effectiveEndTime: v.number(),
  /** True only when there are definitely no buyer-visible lots. */
  empty: v.optional(v.boolean()),
  /** This sale's own buyer's premium as a fraction (0.12 = 12%), when it sets one. */
  defaultBuyerPremiumPct: v.optional(v.number()),
});

/** Raw auction container document shape consumed by {@link toPublicAuction}. */
interface AuctionContainerDoc {
  _id: Id<"auctions">;
  _creationTime: number;
  title: string;
  seedId?: string;
  description?: string;
  bannerImage?: Id<"_storage">;
  startTime: number;
  endTime: number;
  status: "draft" | "published" | "closed";
  defaultBuyerPremiumPct?: number;
  defaultSellerCommissionPct?: number;
  incrementTable?: IncrementTable;
  lotCloseGapSeconds?: number;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * Convert an auction container document into the public shape,
 * resolving its banner image to an accessible URL and counting assigned lots.
 *
 * Without `knownLotCount`, the lot count reads every lot in the sale through
 * `by_auctionId` (`countQuery` has no index count in convex 1.50). Only the
 * admin queries take that path.
 *
 * @param ctx - Query context.
 * @param auction - The auction container document.
 * @param knownLotCount - When given, used as the lot count and the per-sale
 *   lot read is skipped (public feed supplies its buyer-visible count).
 * @returns The auction with a resolved banner URL and lot count.
 */
async function toPublicAuction(
  ctx: QueryCtx,
  auction: AuctionContainerDoc,
  knownLotCount?: number
) {
  const [bannerImageUrl, lotCount] = await Promise.all([
    resolveUrlCached(ctx.storage, auction.bannerImage),
    knownLotCount ??
      countQuery(
        ctx.db
          .query("lots")
          .withIndex("by_auctionId", (q) => q.eq("auctionId", auction._id))
      ),
  ]);

  return {
    _id: auction._id,
    _creationTime: auction._creationTime,
    title: auction.title,
    description: auction.description,
    bannerImageUrl,
    startTime: auction.startTime,
    endTime: auction.endTime,
    status: auction.status,
    defaultBuyerPremiumPct: auction.defaultBuyerPremiumPct,
    createdAt: auction.createdAt,
    updatedAt: auction.updatedAt,
    lotCount,
  };
}

/**
 * {@link toPublicAuction} plus the fields only admins may see.
 *
 * @param ctx - Query context.
 * @param auction - The auction container document.
 * @returns The admin view of the auction.
 */
async function toAdminAuction(ctx: QueryCtx, auction: AuctionContainerDoc) {
  return {
    ...(await toPublicAuction(ctx, auction)),
    createdBy: auction.createdBy,
    defaultSellerCommissionPct: auction.defaultSellerCommissionPct,
    incrementTable: auction.incrementTable,
    lotCloseGapSeconds: auction.lotCloseGapSeconds,
  };
}

/**
 * Validator for a public auction event: the container plus the summary the
 * event cards need. `lotCount` here counts buyer-visible lots only. When
 * `lotCountCapped` is true, `lotCount`, `fromPrice` and `effectiveEndTime` are
 * lower/partial bounds over the lots read, and hidden lots count toward the cap.
 * The live/upcoming/closed bucket is derived on the client from
 * `status`/`startTime`/`effectiveEndTime` (a cached query cannot track time).
 * `lotCount` is exact (read from the per-sale `lots:<auctionId>` counter) and
 * `lotCountCapped` false, except for a sale the backfill has not reached.
 *
 * `openLotCount` counts the lots still `assigned` (not sold, unsold or under
 * consideration, and not hidden); `openLotCountCapped` marks it as a lower
 * bound. It cannot see the clock: in overtime the client lowers its claim.
 */
export const PublishedAuctionValidator = PublicAuctionValidator.extend({
  lotCountCapped: v.boolean(),
  // Optional so a client can meet a server from before these fields.
  openLotCount: v.optional(v.number()),
  openLotCountCapped: v.optional(v.boolean()),
  fromPrice: v.union(v.number(), v.null()),
  leadImageUrls: v.array(v.string()),
  /** Card copies of each of `leadImageUrls`, in the same order. */
  leadImageCards: v.optional(v.array(v.union(cardPhotoValidator, v.null()))),
  location: v.union(v.string(), v.null()),
  effectiveEndTime: v.number(),
  /** A staggered sale's last scheduled lot close; absent without a gap. */
  lastLotCloseTime: v.optional(v.number()),
});

/**
 * The open lot count as clients see it: absent from a server that predates it.
 */
interface OpenLotSummary {
  openLotCount?: number;
  openLotCountCapped?: boolean;
}

/** Lot statuses buyers can see (shared with the per-sale counter). */
const PUBLIC_LOT_STATUSES = SALE_VISIBLE_STATUSES;

/**
 * Orders lots within a sale: by `lotNumber` ascending, numbered lots before
 * un-numbered ones, falling back to `_creationTime` ascending.
 *
 * @param a - First lot.
 * @param b - Second lot.
 * @returns Negative when `a` comes first, positive when `b` does.
 */
export function compareLotsInSale(a: Doc<"lots">, b: Doc<"lots">): number {
  if (a.lotNumber !== undefined && b.lotNumber !== undefined) {
    if (a.lotNumber !== b.lotNumber) return a.lotNumber - b.lotNumber;
  } else if (a.lotNumber !== undefined) {
    return -1;
  } else if (b.lotNumber !== undefined) {
    return 1;
  }
  return a._creationTime - b._creationTime;
}

/**
 * Counts a sale's open lots from the rows `summarizeAuction` already read. With
 * every `assigned` lot read the count is exact. Otherwise it is the per-sale
 * counter less the settled lots, exact when all of those were read; failing
 * that, the open lots seen are only a lower bound.
 *
 * @param perStatus - Rows read per {@link SALE_VISIBLE_STATUSES} entry, each up
 * to the cap plus one.
 * @param exactCount - The per-sale counter, or null when not backfilled.
 * @returns The count and whether it is only a lower bound.
 */
function countOpenLots(
  perStatus: readonly Doc<"lots">[][],
  exactCount: number | null
) {
  const overCap = (rows: Doc<"lots">[]) =>
    rows.length > AUCTION_SUMMARY_LOT_CAP;
  const visible = (rows: Doc<"lots">[]) =>
    rows
      .slice(0, AUCTION_SUMMARY_LOT_CAP)
      .filter((lot) => lot.hiddenByFlags !== true).length;
  const isOpen = (status: Doc<"lots">["status"]) => status === "assigned";

  const openRows = perStatus.filter((_, i) => isOpen(PUBLIC_LOT_STATUSES[i]));
  const settledRows = perStatus.filter(
    (_, i) => !isOpen(PUBLIC_LOT_STATUSES[i])
  );
  const openRead = openRows.reduce((sum, rows) => sum + visible(rows), 0);

  if (!openRows.some(overCap)) return { count: openRead, capped: false };
  if (exactCount !== null && !settledRows.some(overCap)) {
    const settled = settledRows.reduce((sum, rows) => sum + visible(rows), 0);
    return { count: Math.max(0, exactCount - settled), capped: false };
  }
  return { count: openRead, capped: true };
}

/**
 * Builds the public event summary for one auction: buyer-visible lot count,
 * lowest current price, up to {@link AUCTION_SUMMARY_IMAGE_COUNT} lead photos
 * (one per lot, first lots in the sale), the first lot's location and the
 * effective end time (auction end or the latest soft-close extension).
 *
 * Reads at most {@link AUCTION_SUMMARY_LOT_CAP}+1 lots per public status via
 * `by_status_auctionId`; hidden lots count toward that cap. "First lots" means
 * lowest `lotNumber`, with oldest `_creationTime` for lots that have none yet,
 * chosen among the lots read: in a sale larger than the cap the lowest-numbered
 * lots may be missed, which is why `lotCountCapped` flags those results.
 *
 * @param ctx - Query context.
 * @param auction - The auction container document.
 * @returns The summary fields to merge into the auction view.
 */
async function summarizeAuction(ctx: QueryCtx, auction: AuctionContainerDoc) {
  const perStatus = await Promise.all(
    PUBLIC_LOT_STATUSES.map((status) =>
      ctx.db
        .query("lots")
        .withIndex("by_status_auctionId", (q) =>
          q.eq("status", status).eq("auctionId", auction._id)
        )
        .take(AUCTION_SUMMARY_LOT_CAP + 1)
    )
  );
  const lotCountCapped = perStatus.some(
    (rows) => rows.length > AUCTION_SUMMARY_LOT_CAP
  );
  // Read before the slice below, so the open count shares these reads.
  const exactCount = await getAuctionLotCount(ctx, auction._id);
  const open = countOpenLots(perStatus, exactCount);
  const lots = perStatus
    .flatMap((rows) => rows.slice(0, AUCTION_SUMMARY_LOT_CAP))
    .filter((lot) => lot.hiddenByFlags !== true)
    .sort(compareLotsInSale);

  // Resolve while iterating so a deleted storage file is skipped in favour of
  // the next lot's photo (bounded by the lots read above).
  const leadImageUrls: string[] = [];
  const leadImageCards: (CardPhoto | null)[] = [];
  for (const lot of lots) {
    if (leadImageUrls.length >= AUCTION_SUMMARY_IMAGE_COUNT) break;
    const ref = pickLeadImageRef(lot.images);
    const url = ref ? await resolveUrlCached(ctx.storage, ref) : undefined;
    if (url) {
      leadImageUrls.push(url);
      leadImageCards.push(
        (await resolveCardPhoto(ctx.storage, lot, ref)) ?? null
      );
    }
  }

  // With a gap the lots read here may not include the last to close, and a
  // closed sale has no open lot to read it from.
  const staggered = auction.lotCloseGapSeconds !== undefined;
  const lastLotCloseTime = staggered
    ? await lastScheduledCloseTime(ctx, auction)
    : undefined;
  const effectiveEndTime =
    lastLotCloseTime === undefined
      ? lots.reduce(
          (end, lot) => Math.max(end, lot.extendedEndTime ?? 0),
          auction.endTime
        )
      : auction.status === "closed"
        ? lastLotCloseTime
        : await latestOpenCloseTime(ctx, auction);

  // On an open sale, "from" prices only lots still open for bidding; settled
  // lots (sold/unsold) only count when nothing is still assigned. When
  // `lotCountCapped` is true this is a bound over the lots read, not exact.
  const firstLot: Doc<"lots"> | undefined =
    lots.length > 0 ? lots[0] : undefined;
  const assignedLots = lots.filter((lot) => lot.status === "assigned");
  const pricedLots = assignedLots.length > 0 ? assignedLots : lots;

  // The per-sale counter is exact; the capped read is only the fallback for a
  // sale whose counter the backfill has not created yet.
  const openSummary: OpenLotSummary = {
    openLotCount: open.count,
    openLotCountCapped: open.capped,
  };

  return {
    ...openSummary,
    lotCount: exactCount ?? lots.length,
    lotCountCapped: exactCount === null && lotCountCapped,
    fromPrice: pricedLots.length
      ? Math.min(...pricedLots.map((lot) => lot.currentPrice))
      : null,
    leadImageUrls,
    leadImageCards,
    location: firstLot ? firstLot.location : null,
    effectiveEndTime,
    ...(lastLotCloseTime !== undefined && { lastLotCloseTime }),
  };
}

/**
 * Returns every auction container, newest first (admin only), capped at
 * {@link ADMIN_COLLECTION_CAP} so the admin listing can't blow up as the
 * table grows.
 *
 * @param ctx - Convex Query context.
 * @returns Array of auctions with resolved banner URLs and lot counts.
 */
export const getAllAuctionsHandler = async (ctx: QueryCtx) => {
  await requireAdmin(ctx);

  const auctions = await ctx.db
    .query("auctions")
    .order("desc")
    .take(ADMIN_COLLECTION_CAP);
  return await Promise.all(auctions.map((a) => toAdminAuction(ctx, a)));
};

export const getAllAuctions = query({
  args: {},
  returns: v.array(AuctionValidator),
  handler: getAllAuctionsHandler,
});

/**
 * Returns a single auction container by id, with its resolved banner URL and
 * lot count (admin only).
 *
 * @param ctx - Convex Query context.
 * @param args - Handler arguments.
 * @param args.auctionId - The auction container id.
 * @returns The auction, or null if it doesn't exist.
 */
export const getAuctionByIdHandler = async (
  ctx: QueryCtx,
  args: { auctionId: Id<"auctions"> }
) => {
  await requireAdmin(ctx);

  const auction = await ctx.db.get("auctions", args.auctionId);
  if (!auction) return null;
  return await toAdminAuction(ctx, auction);
};

export const getAuctionById = query({
  args: { auctionId: v.id("auctions") },
  returns: v.union(AuctionValidator, v.null()),
  handler: getAuctionByIdHandler,
});

/**
 * Returns a paginated page of published/closed auction containers, newest
 * start first, for the public auction gallery. Draft containers are never
 * exposed publicly.
 *
 * When `status` is provided, filters server-side:
 * - `"active"`: only `status: "published"` auctions
 * - `"closed"`: only `status: "closed"` auctions
 * - `"all"` (default): both published and closed merged by startTime
 *
 * Results are a union of two indexes (`by_status`) merged and re-sorted by
 * `startTime`, so a true cross-index cursor isn't feasible without a bigger
 * redesign. Instead each status side is capped at
 * {@link PUBLISHED_AUCTIONS_STATUS_CAP} before merging, and pagination is a
 * manual offset cursor over the merged, sorted list.
 *
 * @param ctx - Convex Query context.
 * @param args - Handler arguments.
 * @param args.paginationOpts - Pagination options (numItems and cursor).
 * @param args.status - Optional status filter (`"active"` | `"closed"` | `"all"`).
 * @returns Standard pagination result: `{ page, isDone, continueCursor }`.
 */
export const getPublishedAuctionsHandler = async (
  ctx: QueryCtx,
  args: {
    paginationOpts: PaginationOptions;
    status?: "active" | "closed" | "all";
  }
) => {
  const statusFilter = args.status ?? "all";

  let published: AuctionContainerDoc[] = [];
  let closed: AuctionContainerDoc[] = [];

  if (statusFilter === "active" || statusFilter === "all") {
    published = await ctx.db
      .query("auctions")
      .withIndex("by_status", (q) => q.eq("status", "published"))
      .order("desc")
      .take(PUBLISHED_AUCTIONS_STATUS_CAP);
  }

  if (statusFilter === "closed" || statusFilter === "all") {
    closed = await ctx.db
      .query("auctions")
      .withIndex("by_status", (q) => q.eq("status", "closed"))
      .order("desc")
      .take(PUBLISHED_AUCTIONS_STATUS_CAP);
  }

  const all = [...published, ...closed].sort(
    (a, b) => b.startTime - a.startTime
  );

  // Each event reads up to 3 x (cap+1) lots, so the page size is clamped.
  const numItems = Math.max(
    1,
    Math.min(args.paginationOpts.numItems, PUBLISHED_AUCTIONS_MAX_PAGE_SIZE)
  );
  const startIndex = parseOffsetCursor(args.paginationOpts.cursor);

  const paginatedSlice = all.slice(startIndex, startIndex + numItems);
  const page = await Promise.all(
    paginatedSlice.map(async (auction) => {
      const summary = await summarizeAuction(ctx, auction);
      // The buyer-visible lotCount replaces the all-lots index count.
      const view = await toPublicAuction(ctx, auction, summary.lotCount);
      return { ...view, ...summary, ...publicCatalogueSaleCopy(auction) };
    })
  );

  const nextIndex = startIndex + numItems;
  const isDone = all.length <= nextIndex;

  return {
    page,
    isDone,
    continueCursor: isDone ? "" : nextIndex.toString(),
  };
};

export const getPublishedAuctions = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(
      v.union(v.literal("active"), v.literal("closed"), v.literal("all"))
    ),
  },
  returns: v.object({
    page: v.array(PublishedAuctionValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: getPublishedAuctionsHandler,
});

/**
 * Returns the public header of one published or closed sale for the event
 * page, with `effectiveEndTime` (when its last open lot closes). The lots come
 * from `getEventLots`. Reads only the open lot extended furthest and, with a
 * gap, the highest-numbered one (and any hidden ones above them). Drafts are
 * never exposed.
 *
 * @param ctx - Convex Query context.
 * @param args - Handler arguments.
 * @param args.auctionId - The auction container id.
 * @returns The header, or null if missing or still a draft.
 */
export const getPublishedAuctionHandler = async (
  ctx: QueryCtx,
  args: { auctionId: Id<"auctions"> }
) => {
  const auction = await ctx.db.get("auctions", args.auctionId);
  if (!auction || auction.status === "draft") return null;

  const [bannerImageUrl, effectiveEndTime] = await Promise.all([
    resolveUrlCached(ctx.storage, auction.bannerImage),
    auction.status === "closed"
      ? lastScheduledCloseTime(ctx, auction)
      : latestOpenCloseTime(ctx, auction),
  ]);

  return {
    _id: auction._id,
    ...publicCatalogueSaleCopy(auction),
    bannerImageUrl,
    startTime: auction.startTime,
    endTime: auction.endTime,
    status: auction.status,
    defaultBuyerPremiumPct: auction.defaultBuyerPremiumPct,
    effectiveEndTime,
  };
};

/**
 * Confirm that the sale is empty from its visible-lot counter, or a bounded
 * read for legacy sales without one. A capped read cannot establish emptiness.
 *
 * @param ctx - Query context
 * @param auctionId - The sale to check
 * @returns Whether there are definitely no buyer-visible lots
 */
export async function isKnownEmptySale(
  ctx: QueryCtx,
  auctionId: Id<"auctions">
): Promise<boolean> {
  const count = await getAuctionLotCount(ctx, auctionId);
  if (count !== null) return count === 0;

  const emptyByStatus = await Promise.all(
    SALE_VISIBLE_STATUSES.map(async (status) => {
      const rows = ctx.db
        .query("lots")
        .withIndex("by_status_auctionId", (q) =>
          q.eq("status", status).eq("auctionId", auctionId)
        );
      let hidden = 0;
      for await (const lot of rows) {
        if (lot.hiddenByFlags !== true) return false;
        hidden++;
        if (hidden > AUCTION_SUMMARY_LOT_CAP) return false;
      }
      return true;
    })
  );
  return emptyByStatus.every(Boolean);
}

export const getPublishedAuction = query({
  args: { auctionId: v.id("auctions") },
  returns: v.union(AuctionDetailValidator, v.null()),
  handler: async (ctx, args) => {
    const header = await getPublishedAuctionHandler(ctx, args);
    if (!header) return null;
    return {
      ...header,
      empty:
        header.status === "published"
          ? await isKnownEmptySale(ctx, header._id)
          : undefined,
    };
  },
});

/**
 * Returns lots eligible for assignment (status "approved", not yet assigned
 * to any auction) plus the lots currently assigned to the given auction
 * (admin only) — everything an admin needs to manage one auction's roster.
 *
 * @param ctx - Convex Query context.
 * @param args - Handler arguments.
 * @param args.auctionId - The auction container to load assigned lots for.
 * @returns `{ unassigned, assigned }` lot summaries.
 */
export const getAssignmentCandidatesHandler = async (
  ctx: QueryCtx,
  args: { auctionId: Id<"auctions"> }
) => {
  await requireAdmin(ctx);

  // The approved-lots bucket is an admin moderation queue that would
  // otherwise grow unbounded; cap it and keep the assignment scan precise.
  const [approvedLots, auctionLots] = await Promise.all([
    ctx.db
      .query("lots")
      .withIndex("by_status", (q) => q.eq("status", "approved"))
      .take(ADMIN_COLLECTION_CAP),
    ctx.db
      .query("lots")
      .withIndex("by_auctionId", (q) => q.eq("auctionId", args.auctionId))
      .collect(),
  ]);

  const [unassigned, assigned] = await Promise.all([
    toOwnerLotSummaries(ctx, approvedLots),
    toOwnerLotSummaries(ctx, auctionLots),
  ]);

  return { unassigned, assigned };
};

export const getAssignmentCandidates = query({
  args: { auctionId: v.id("auctions") },
  returns: v.object({
    unassigned: v.array(OwnerLotSummaryValidator),
    assigned: v.array(OwnerLotSummaryValidator),
  }),
  handler: getAssignmentCandidatesHandler,
});
