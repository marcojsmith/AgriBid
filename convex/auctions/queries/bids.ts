import { v } from "convex/values";

import {
  paginationOptsValidator,
  query,
  type QueryCtx,
  LotSummaryValidator,
  getAuthenticatedUserId,
  type PaginationOptions,
} from "./shared";
import type { Doc, Id } from "../../_generated/dataModel";
import { getBuyerPremiumPct } from "../../admin/platformSettings";
import { BidValidator, activeBuyerFees, toLotSummaries } from "../helpers";
import { countUpTo } from "../../admin_utils";
import { MAX_RESULTS_CAP } from "../../constants";
import { getAuthenticatedProfile } from "../../lib/auth";
import { percentToFraction, resolveBuyerPremium } from "../../lib/buyerPremium";
import { nextMinBid } from "../../lib/nextMinBid";
import { resolveDisplayNames } from "../../lib/userNames";
import { canViewLot, visibleLots } from "../../lib/lotVisibility";

/**
 * Returns paginated bids for a lot with bidder names.
 * Hides real bidder names and ids from everyone but admins (the seller too). `totalCount` stops
 * at `MAX_RESULTS_CAP`.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @param args.lotId - The lot ID to fetch bids for
 * @param args.paginationOpts - Pagination options
 * @returns Paginated bids with bidder names; empty when the caller may not see
 * the lot
 */
export const getLotBidsHandler = async (
  ctx: QueryCtx,
  args: {
    lotId: Id<"lots">;
    paginationOpts: PaginationOptions;
  }
) => {
  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot || !(await canViewLot(ctx, lot))) {
    return { page: [], isDone: true, continueCursor: "", totalCount: 0 };
  }

  const bidsQuery = ctx.db
    .query("bids")
    .withIndex("by_lot", (q) => q.eq("lotId", args.lotId));

  // Public: the total stops at MAX_RESULTS_CAP (reads at most one more bid).
  const [bidsResult, { count: totalCount }] = await Promise.all([
    bidsQuery.order("desc").paginate(args.paginationOpts),
    countUpTo(
      ctx.db
        .query("bids")
        .withIndex("by_lot", (q) => q.eq("lotId", args.lotId)),
      MAX_RESULTS_CAP
    ),
  ]);

  const bids = bidsResult.page;

  const uniqueBidderIds = Array.from(
    new Set(bids.map((b: Doc<"bids">) => b.bidderId))
  );

  // Only admins learn who bid. The seller is treated like everyone else: a
  // seller must not identify bidders or the winner before the buyer's payment
  // is confirmed (and then only through the collection details).
  const auth = await getAuthenticatedProfile(ctx);
  const isAdmin = auth?.profile?.role === "admin";

  const bidderNames = new Map<string, string>();
  if (isAdmin) {
    const resolved = await resolveDisplayNames(ctx, uniqueBidderIds, {
      fallback: "Anonymous",
    });
    for (const [bidderId, bidderName] of resolved) {
      bidderNames.set(bidderId, bidderName);
    }
  } else {
    for (const bidderId of uniqueBidderIds) {
      if (bidderId) bidderNames.set(bidderId, "Bidder");
    }
  }

  // Bidder ids identify accounts: only admins receive them.
  const page = bids.map((bid: Doc<"bids">) => {
    const { _id, _creationTime, lotId, bidderId, amount, timestamp, status } =
      bid;
    return {
      _id,
      _creationTime,
      lotId,
      amount,
      timestamp,
      status,
      ...(isAdmin ? { bidderId } : {}),
      bidderName: bidderNames.get(bidderId) ?? "Anonymous",
    };
  });

  return {
    ...bidsResult,
    page,
    totalCount,
  };
};

/**
 * Query: Get paginated lot bids with bidder names.
 * Args: lotId, paginationOpts
 *
 * @returns Paginated bids with bidder names
 */
export const getLotBids = query({
  args: {
    lotId: v.id("lots"),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(BidValidator),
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
  handler: getLotBidsHandler,
});

/**
 * Returns the bid count for a lot, at most {@link MAX_RESULTS_CAP} (public, so
 * it reads at most one bid more than the cap).
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @param args.lotId - The lot ID
 * @returns The bid count, capped; 0 when the caller may not see the lot
 */
export const getLotBidCountHandler = async (
  ctx: QueryCtx,
  args: { lotId: Id<"lots"> }
) => {
  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot || !(await canViewLot(ctx, lot))) return 0;

  const { count } = await countUpTo(
    ctx.db.query("bids").withIndex("by_lot", (q) => q.eq("lotId", args.lotId)),
    MAX_RESULTS_CAP
  );
  return count;
};

/**
 * Query: Get lot bid count.
 * Args: lotId
 *
 * @returns The bid count
 */
export const getLotBidCount = query({
  args: { lotId: v.id("lots") },
  returns: v.number(),
  handler: getLotBidCountHandler,
});

/** Newest bids read to find the lots the caller bid on. */
const OVERVIEW_BID_CAP = 600;

/** Distinct lots considered for the overview (newest bid first). */
const OVERVIEW_LOT_CAP = 200;

/** Rows returned in the "Lost" tab. */
const OVERVIEW_LOST_CAP = 50;

/** Payment rows counted for the "Won" tab. */
const WON_COUNT_CAP = 500;

/** Watchlist rows counted for the "Watching" tab. */
const WATCHING_COUNT_CAP = 500;

/** One lot on the My bids tabs: the summary plus the caller's position. */
const MyBidRowValidator = v.object({
  ...LotSummaryValidator.fields,
  myHighestBid: v.number(),
  /** `assigned` and the caller leads. */
  isWinning: v.boolean(),
  /** `under_consideration` and the caller's bid is the top bid. */
  isLeadingConsideration: v.boolean(),
  /** The lowest amount the next bid may be (what the confirm sheet starts at). */
  nextMinBid: v.number(),
  /** Buyer's premium as a fraction (0.12 = 12%) and fixed fees, for the confirm sheet. */
  buyerPremiumFraction: v.number(),
  buyerFixedFees: v.number(),
});

/** The result shape of {@link getMyBidsOverviewHandler}. */
const MyBidsOverviewValidator = v.object({
  bidding: v.array(MyBidRowValidator),
  lost: v.array(MyBidRowValidator),
  counts: v.object({
    bidding: v.number(),
    won: v.number(),
    lost: v.number(),
    watching: v.number(),
  }),
});

/**
 * The My bids tabs in one read: lots the caller is bidding on (live, then under
 * consideration), lots they lost, and the counts for all four tabs.
 *
 * Lots come from the caller's newest {@link OVERVIEW_BID_CAP} non-voided bids
 * (via `by_bidder_timestamp`), deduped, newest first, at most
 * {@link OVERVIEW_LOT_CAP} lots. Older bids and lots are not listed.
 *
 * - `bidding`: `assigned` lots by effective end time (soonest first), then
 *   `under_consideration` lots by decision deadline.
 * - `lost`: sold to someone else or unsold (a lot declined or expired after
 *   consideration is unsold), newest bid first, at most {@link OVERVIEW_LOST_CAP}.
 * - `counts.bidding` / `counts.lost`: the buckets within the caps above (lost is
 *   counted before its row cap). `counts.won` is the caller's payment rows
 *   only (the Won tab lists exactly those; wins sold before payments existed
 *   have no row and are not counted). `counts.watching` is capped at
 *   {@link WATCHING_COUNT_CAP}. Lots the caller may not see (see
 *   {@link canViewLot}) are neither listed in `bidding` nor counted.
 *
 * @param ctx - Convex Query context
 * @returns The overview, empty when signed out
 */
export const getMyBidsOverviewHandler = async (ctx: QueryCtx) => {
  const userId = await getAuthenticatedUserId(ctx);
  if (!userId) {
    return {
      bidding: [],
      lost: [],
      counts: { bidding: 0, won: 0, lost: 0, watching: 0 },
    };
  }

  const bids = await ctx.db
    .query("bids")
    .withIndex("by_bidder_timestamp", (q) => q.eq("bidderId", userId))
    .filter((q) => q.neq(q.field("status"), "voided"))
    .order("desc")
    .take(OVERVIEW_BID_CAP);

  const lotIds = new Set<Id<"lots">>();
  for (const bid of bids) {
    if (lotIds.size >= OVERVIEW_LOT_CAP) break;
    lotIds.add(bid.lotId);
  }
  const lots = (
    await Promise.all(Array.from(lotIds, (id) => ctx.db.get("lots", id)))
  ).filter((lot): lot is Doc<"lots"> => lot !== null);
  // A bidder's own bids on one lot only ever go up (each must beat the price),
  // so their newest non-voided bid is their highest: one read per lot instead
  // of collecting every bid they placed on it.
  const highestBids = new Map<Id<"lots">, number>();
  await Promise.all(
    Array.from(lotIds, async (lotId) => {
      const newest = await ctx.db
        .query("bids")
        .withIndex("by_bidder_lot", (q) =>
          q.eq("bidderId", userId).eq("lotId", lotId)
        )
        .order("desc")
        .filter((q) => q.neq(q.field("status"), "voided"))
        .first();
      if (newest) highestBids.set(lotId, newest.amount);
    })
  );

  const open: Doc<"lots">[] = [];
  const considering: Doc<"lots">[] = [];
  const lostLots: Doc<"lots">[] = [];
  for (const lot of lots) {
    if (lot.status === "assigned") open.push(lot);
    else if (lot.status === "under_consideration") considering.push(lot);
    else if (lot.status === "unsold") lostLots.push(lot);
    else if (lot.status === "sold" && lot.winnerId !== userId) {
      lostLots.push(lot);
    }
  }

  // A lot listed again in a sale that is still a draft is not shown yet.
  const live = await visibleLots(ctx, open);

  const lostPage = lostLots.slice(0, OVERVIEW_LOST_CAP);
  const selected = [...live, ...considering, ...lostPage];
  const [summaries, buyerFees, platformPct] = await Promise.all([
    toLotSummaries(ctx, selected),
    activeBuyerFees(ctx),
    getBuyerPremiumPct(ctx),
  ]);
  const summaryById = new Map(summaries.map((s) => [s._id, s]));

  const toRow = async (lot: Doc<"lots">) => {
    const summary = summaryById.get(lot._id);
    const highestBid = highestBids.get(lot._id);
    if (!summary || highestBid === undefined) return null;
    const premium = await resolveBuyerPremium(ctx, lot);
    const isLeader = lot.winnerId === userId;
    return {
      ...summary,
      myHighestBid: highestBid,
      isWinning:
        lot.status === "assigned" &&
        highestBid === lot.currentPrice &&
        isLeader,
      isLeadingConsideration: lot.status === "under_consideration" && isLeader,
      // The caller holds a valid bid here, so the lot has bids.
      nextMinBid: nextMinBid(lot, true),
      buyerPremiumFraction:
        premium.rate ??
        buyerFees.rowsFraction ??
        percentToFraction(platformPct),
      buyerFixedFees: buyerFees.fixedFees,
    };
  };
  const rows = async (list: Doc<"lots">[]) =>
    (await Promise.all(list.map(toRow))).filter((row) => row !== null);
  const endOf = (lot: Doc<"lots">) =>
    lot.extendedEndTime ??
    summaryById.get(lot._id)?.auctionEndTime ??
    Number.MAX_SAFE_INTEGER;

  const bidding = [
    ...(await rows([...live].sort((a, b) => endOf(a) - endOf(b)))),
    ...(await rows(
      [...considering].sort(
        (a, b) =>
          (a.considerationDeadline ?? Number.MAX_SAFE_INTEGER) -
          (b.considerationDeadline ?? Number.MAX_SAFE_INTEGER)
      )
    )),
  ];
  const lost = await rows(lostPage);

  const [payments, watching] = await Promise.all([
    ctx.db
      .query("lotPayments")
      .withIndex("by_buyerId_and_createdAt", (q) => q.eq("buyerId", userId))
      .take(WON_COUNT_CAP),
    ctx.db
      .query("watchlist")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(WATCHING_COUNT_CAP),
  ]);
  // Counted the way the Watching tab lists them.
  const watched = await Promise.all(
    watching.map((row) => ctx.db.get("lots", row.lotId))
  );
  const watchingCount = (
    await visibleLots(
      ctx,
      watched.filter((lot): lot is Doc<"lots"> => lot !== null)
    )
  ).length;

  return {
    bidding,
    lost,
    counts: {
      bidding: bidding.length,
      won: payments.length,
      lost: lostLots.length,
      watching: watchingCount,
    },
  };
};

/**
 * Query: the My bids tabs (Bidding, Lost) with the Won and Watching counts.
 * See {@link getMyBidsOverviewHandler} for the caps.
 *
 * @returns The overview
 */
export const getMyBidsOverview = query({
  args: {},
  returns: MyBidsOverviewValidator,
  handler: getMyBidsOverviewHandler,
});
