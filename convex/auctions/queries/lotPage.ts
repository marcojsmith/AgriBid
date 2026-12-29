import { v } from "convex/values";

import { query, type QueryCtx } from "./shared";
import { internalQuery } from "../../_generated/server";
import { EventLotValidator, loadEventLots, toEventLotCard } from "./eventLots";
import type { Doc, Id } from "../../_generated/dataModel";
import { getAuthUser, resolveUserId } from "../../lib/auth";
import { newestValidBids } from "../../lib/bidHistory";
import { isCurrentSaleBid } from "../../lib/bidRank";
import { currentSaleLeadingBid } from "../../lib/saleLeader";
import { getStoredBidderNumbers } from "../../lib/bidderNumbers";
import { publicCatalogueSaleTitle } from "../../lib/catalogueSaleCopy";
import {
  countedAuctionId,
  getAuctionLotCount,
  getBidCount,
  SALE_VISIBLE_STATUSES,
} from "../../lib/lotCounters";
import {
  LOT_BID_HISTORY_LIMIT,
  LOT_BID_PREVIEW_LIMIT,
  MORE_IN_SALE_LIMIT,
  MORE_IN_SALE_SCAN_LIMIT,
} from "../../constants";
import { pickLeadImageRef } from "../../lib/lotSpecs";
import { resolveSizedUrl } from "../../lib/photoViews";
import {
  canViewLot,
  publicLotCheck,
  visibleLots,
} from "../../lib/lotVisibility";
import { isLotStillOn } from "../../lib/returnLot";
import { lotCloseTime } from "../../lib/lotClose";

/** Public lot statuses whose bid history may be shown. */
export const PUBLIC_STATUSES: readonly string[] = [
  "assigned",
  "under_consideration",
  "sold",
  "unsold",
];

export { LOT_BID_HISTORY_LIMIT };

/** Internal experiment: current public lot state bound to the expected sale. */
export const getCompactLiveState = internalQuery({
  args: { lotId: v.id("lots"), auctionId: v.id("auctions") },
  returns: v.union(
    v.null(),
    v.object({
      auctionId: v.id("auctions"),
      currentPrice: v.number(),
      saleAssignedAt: v.union(v.number(), v.null()),
      status: v.union(
        v.literal("assigned"),
        v.literal("under_consideration"),
        v.literal("sold"),
        v.literal("unsold")
      ),
      saleStatus: v.union(v.literal("published"), v.literal("closed")),
      startsAt: v.number(),
      closesAt: v.number(),
    })
  ),
  handler: async (ctx, { lotId, auctionId }) => {
    const lot = await ctx.db.get("lots", lotId);
    if (lot?.auctionId !== auctionId || !(await publicLotCheck(ctx)(lot)))
      return null;
    const sale = await ctx.db.get("auctions", auctionId);
    if (!sale || sale.status === "draft") return null;
    if (
      lot.status !== "assigned" &&
      lot.status !== "under_consideration" &&
      lot.status !== "sold" &&
      lot.status !== "unsold"
    )
      return null;
    return {
      auctionId,
      currentPrice: lot.currentPrice,
      saleAssignedAt: lot.saleAssignedAt ?? null,
      status: lot.status,
      saleStatus: sale.status,
      startsAt: sale.startTime,
      closesAt: lotCloseTime(lot, sale),
    };
  },
});

/** Bids read to find the caller's own highest bid on one lot. */
const MY_BIDS_READ_CAP = 200;

/** Bids read (oldest first) to number a lot's bidders in first-bid order. */
const BIDDER_ORDINAL_READ_CAP = 500;

/**
 * Numbers a lot's bidders in the order they first bid: "Bidder 1", "Bidder 2".
 * Per-lot, stable as bids arrive, collision-free, and carries nothing derived
 * from the user id, so it cannot be matched back to anyone. Bidders beyond the
 * read cap are labelled "Bidder". Only for lots without stored numbers.
 *
 * @param ctx - Query context
 * @param lotId - The lot
 * @returns Map of bidder id to label
 */
async function bidderLabels(
  ctx: QueryCtx,
  lotId: Id<"lots">
): Promise<Map<string, string>> {
  const rows = await ctx.db
    .query("bids")
    .withIndex("by_lot", (q) => q.eq("lotId", lotId))
    .order("asc")
    .take(BIDDER_ORDINAL_READ_CAP);
  const labels = new Map<string, string>();
  for (const bid of rows) {
    if (!labels.has(bid.bidderId)) {
      labels.set(bid.bidderId, `Bidder ${String(labels.size + 1)}`);
    }
  }
  return labels;
}

/**
 * Labels for the bidders of the rows shown: from their stored numbers, or, when
 * any of them has none, numbered from the lot's bids.
 *
 * @param ctx - Query context
 * @param lotId - The lot
 * @param bidderIds - The bidders who need a label
 * @returns Map of bidder id to label
 */
async function shownBidderLabels(
  ctx: QueryCtx,
  lotId: Id<"lots">,
  bidderIds: Set<string>
): Promise<Map<string, string>> {
  const numbers = await getStoredBidderNumbers(ctx, lotId, bidderIds);
  if (!numbers) return await bidderLabels(ctx, lotId);
  return new Map(
    [...numbers].map(([id, number]) => [id, `Bidder ${String(number)}`])
  );
}

/** Validator for one row of the public bid history. */
const BidHistoryRowValidator = v.object({
  _id: v.id("bids"),
  amount: v.number(),
  timestamp: v.number(),
  /** "You" for the caller's own bids, otherwise a masked label. */
  label: v.string(),
  isMine: v.boolean(),
});

/**
 * Whether anyone may see a lot's bids.
 *
 * @param lot - The lot, or null
 * @returns True for a public lot
 */
function isPublicLot(lot: Doc<"lots"> | null): lot is Doc<"lots"> {
  return lot !== null && PUBLIC_STATUSES.includes(lot.status);
}

/**
 * Public: the newest bids on a lot with masked bidder labels, "You" for the
 * caller's own bids, and the total count. Bounded to
 * {@link LOT_BID_HISTORY_LIMIT} rows, or {@link LOT_BID_PREVIEW_LIMIT} for the
 * short list. Bidder ids and names are never returned.
 *
 * @param ctx - Query context
 * @param args - Query arguments
 * @param args.lotId - The lot
 * @param args.preview - Send only the rows the page lists before "Show all".
 *   Absent for pages loaded before the short list, which get up to 20.
 * @returns Recent bids, whether there are more, and the total number of bids
 */
export async function getLotBidHistoryHandler(
  ctx: QueryCtx,
  args: { lotId: Id<"lots">; preview?: boolean }
) {
  const lot = await ctx.db.get("lots", args.lotId);
  if (!isPublicLot(lot) || !(await canViewLot(ctx, lot))) {
    return { bids: [], total: 0, hasMore: false };
  }

  const authUser = await getAuthUser(ctx);
  const myId = authUser ? resolveUserId(authUser) : null;
  const limit = args.preview ? LOT_BID_PREVIEW_LIMIT : LOT_BID_HISTORY_LIMIT;
  const found = await newestValidBids(ctx, lot, limit);
  const shown = found.slice(0, limit);
  const others = shown.map((bid) => bid.bidderId).filter((id) => id !== myId);
  const labels = await shownBidderLabels(ctx, lot._id, new Set(others));

  return {
    bids: shown.map((bid) => {
      const isMine = myId !== null && bid.bidderId === myId;
      return {
        _id: bid._id,
        amount: bid.amount,
        timestamp: bid.timestamp,
        label: isMine ? "You" : (labels.get(bid.bidderId) ?? "Bidder"),
        isMine,
      };
    }),
    total: await getBidCount(ctx, lot._id),
    hasMore: found.length > limit,
  };
}

/** Public query: masked bid history for the lot page. */
export const getLotBidHistory = query({
  args: { lotId: v.id("lots"), preview: v.optional(v.boolean()) },
  returns: v.object({
    bids: v.array(BidHistoryRowValidator),
    total: v.number(),
    /** More bids than the rows returned. */
    hasMore: v.boolean(),
  }),
  handler: getLotBidHistoryHandler,
});

/**
 * The caller's position on a lot: `leading` when their bid is the highest,
 * `outbid` when they have bid but someone is higher, `none` otherwise (also
 * for signed-out callers).
 *
 * @param ctx - Query context
 * @param args - Query arguments
 * @param args.lotId - The lot
 * @returns The state and the caller's highest valid bid
 */
export async function getMyLotBidStateHandler(
  ctx: QueryCtx,
  args: { lotId: Id<"lots"> }
) {
  const none = { state: "none" as const, myHighest: null };
  const authUser = await getAuthUser(ctx);
  const myId = authUser ? resolveUserId(authUser) : null;
  if (myId === null) return none;
  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot || !(await canViewLot(ctx, lot))) return none;

  const mine = await ctx.db
    .query("bids")
    .withIndex("by_bidder_lot", (q) =>
      q.eq("bidderId", myId).eq("lotId", args.lotId)
    )
    // Newest first, so bids from earlier sales cannot fill the read.
    .order("desc")
    .take(MY_BIDS_READ_CAP);
  const myAmounts = mine
    .filter((bid) => bid.status !== "voided" && isCurrentSaleBid(bid, lot))
    .map((bid) => bid.amount);
  if (myAmounts.length === 0) return none;
  const myHighest = Math.max(...myAmounts);

  const top = await currentSaleLeadingBid(ctx, lot);
  const leading = top?.bidderId === myId;
  return {
    state: leading ? ("leading" as const) : ("outbid" as const),
    myHighest,
  };
}

/** Authed query: is the caller leading or outbid on this lot. */
export const getMyLotBidState = query({
  args: { lotId: v.id("lots") },
  returns: v.object({
    state: v.union(
      v.literal("none"),
      v.literal("leading"),
      v.literal("outbid")
    ),
    myHighest: v.union(v.number(), v.null()),
  }),
  handler: getMyLotBidStateHandler,
});

/** A neighbouring lot in the same sale. */
const NeighbourValidator = v.union(
  v.null(),
  v.object({ _id: v.id("lots"), lotNumber: v.number() })
);

/**
 * Public: the lots before and after this one in its sale (by lot number), for
 * the "‹ Lot 2 · Lot 4 ›" navigation. Hidden and non-public lots are skipped,
 * as are lots the caller may not see.
 *
 * @param ctx - Query context
 * @param args - Query arguments
 * @param args.lotId - The lot
 * @returns The previous and next lot, each null at the ends of the sale
 */
export async function getLotNeighboursHandler(
  ctx: QueryCtx,
  args: { lotId: Id<"lots"> }
) {
  const lot = await ctx.db.get("lots", args.lotId);
  const auctionId = lot?.auctionId;
  const lotNumber = lot?.lotNumber;
  if (
    !isPublicLot(lot) ||
    auctionId === undefined ||
    lotNumber === undefined ||
    !(await canViewLot(ctx, lot))
  ) {
    return { prev: null, next: null };
  }

  const pick = async (direction: "prev" | "next") => {
    const rows = await ctx.db
      .query("lots")
      .withIndex("by_auctionId_lotNumber", (q) =>
        direction === "prev"
          ? q.eq("auctionId", auctionId).lt("lotNumber", lotNumber)
          : q.eq("auctionId", auctionId).gt("lotNumber", lotNumber)
      )
      .order(direction === "prev" ? "desc" : "asc")
      .take(10);
    const listed = rows.filter(
      (row) =>
        PUBLIC_STATUSES.includes(row.status) &&
        row.hiddenByFlags !== true &&
        row.lotNumber !== undefined
    );
    const [found] = await visibleLots(ctx, listed);
    return found?.lotNumber !== undefined
      ? { _id: found._id, lotNumber: found.lotNumber }
      : null;
  };

  const [prev, next] = await Promise.all([pick("prev"), pick("next")]);
  return { prev, next };
}

/** Public query: previous and next lot of the sale. */
export const getLotNeighbours = query({
  args: { lotId: v.id("lots") },
  returns: v.object({ prev: NeighbourValidator, next: NeighbourValidator }),
  handler: getLotNeighboursHandler,
});

/**
 * Public: the few fields a "Continuing to Lot 3" banner needs. Null for a lot
 * that is not buyer-visible (hidden, not in a sale, not a public status) or
 * whose sale is a draft. Never returns prices, seller or bidders.
 *
 * @param ctx - Query context
 * @param args - Query arguments
 * @param args.lotId - The lot
 * @returns The headline, or null
 */
export async function getLotHeadlineHandler(
  ctx: QueryCtx,
  args: { lotId: string }
) {
  // Accepts any string (it can come from a URL): not a lot id means no lot.
  const lotId = ctx.db.normalizeId("lots", args.lotId);
  if (!lotId) return null;
  const lot = await ctx.db.get("lots", lotId);
  if (!lot || lot.hiddenByFlags === true || lot.auctionId === undefined) {
    return null;
  }
  if (!SALE_VISIBLE_STATUSES.some((status) => status === lot.status)) {
    return null;
  }
  const auction = await ctx.db.get("auctions", lot.auctionId);
  if (!auction || auction.status === "draft") return null;

  const photoUrl = await resolveSizedUrl(
    ctx.storage,
    lot,
    pickLeadImageRef(lot.images),
    "small"
  );
  return {
    lotNumber: lot.lotNumber,
    title: lot.title,
    closesAt: lotCloseTime(lot, auction),
    open: isLotStillOn(lot, auction, Date.now()),
    started: auction.startTime <= Date.now(),
    photoUrl,
  };
}

/** Public query: a lot's headline (number, title, close time, photo). */
export const getLotHeadline = query({
  args: { lotId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      lotNumber: v.optional(v.number()),
      title: v.string(),
      closesAt: v.optional(v.number()),
      /** Whether it can still be bid on, now or once its sale opens. */
      open: v.boolean(),
      /** False until the sale opens for bidding. */
      started: v.boolean(),
      photoUrl: v.optional(v.string()),
    })
  ),
  handler: getLotHeadlineHandler,
});

/**
 * Public: the little the lot page says about its sale (the back link): the
 * title and how many lots it has. The total is the per-sale counter, so a bid
 * does not re-run this; a sale without one is counted from the bounded read the
 * sale page uses.
 *
 * @param ctx - Query context
 * @param args - Query arguments
 * @param args.auctionId - The sale
 * @returns The title and total, or null if missing or still a draft
 */
export async function getLotSaleSummaryHandler(
  ctx: QueryCtx,
  args: { auctionId: Id<"auctions"> }
) {
  const auction = await ctx.db.get("auctions", args.auctionId);
  if (!auction || auction.status === "draft") return null;
  const sale = { _id: auction._id, title: publicCatalogueSaleTitle(auction) };

  const exact = await getAuctionLotCount(ctx, auction._id);
  if (exact !== null) return { ...sale, total: exact, capped: false };
  const { lots, capped } = await loadEventLots(ctx, auction._id);
  return { ...sale, total: lots.length, capped };
}

/** Public query: the sale's title and lot total for the lot page. */
export const getLotSaleSummary = query({
  args: { auctionId: v.id("auctions") },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("auctions"),
      title: v.string(),
      total: v.number(),
      /** True when `total` is only a lower bound. */
      capped: v.boolean(),
    })
  ),
  handler: getLotSaleSummaryHandler,
});

/**
 * The first buyer-visible lots of a sale in sale order (lot number, then
 * un-numbered lots oldest first). Stops reading once it has enough, and after
 * {@link MORE_IN_SALE_SCAN_LIMIT} lots at most.
 *
 * @param ctx - Query context
 * @param auctionId - The sale
 * @returns At most {@link MORE_IN_SALE_LIMIT} lots
 */
async function firstSaleLots(
  ctx: QueryCtx,
  auctionId: Id<"auctions">
): Promise<Doc<"lots">[]> {
  // Un-numbered lots sort first in the index but last on the page, so they are
  // a second range.
  const ranges = [
    ctx.db
      .query("lots")
      .withIndex("by_auctionId_lotNumber", (q) =>
        q.eq("auctionId", auctionId).gte("lotNumber", Number.NEGATIVE_INFINITY)
      ),
    ctx.db
      .query("lots")
      .withIndex("by_auctionId_lotNumber", (q) =>
        q.eq("auctionId", auctionId).eq("lotNumber", undefined)
      ),
  ];
  const found: Doc<"lots">[] = [];
  let scanned = 0;
  for (const range of ranges) {
    for await (const lot of range) {
      scanned++;
      // The per-sale counter's rule: a buyer-visible status and not hidden.
      if (countedAuctionId(lot) !== null) found.push(lot);
      if (
        found.length === MORE_IN_SALE_LIMIT ||
        scanned === MORE_IN_SALE_SCAN_LIMIT
      ) {
        return found;
      }
    }
  }
  return found;
}

/**
 * Public: the cards for "More in this sale": the sale's first
 * {@link MORE_IN_SALE_LIMIT} lots, as the sale page lists them. The page drops
 * the lot it is showing. Draft and missing sales read no lots.
 *
 * @param ctx - Query context
 * @param args - Query arguments
 * @param args.auctionId - The sale
 * @returns The cards
 */
export async function getMoreInSaleHandler(
  ctx: QueryCtx,
  args: { auctionId: Id<"auctions"> }
) {
  const auction = await ctx.db.get("auctions", args.auctionId);
  if (!auction || auction.status === "draft") return [];
  const lots = await firstSaleLots(ctx, auction._id);
  return await Promise.all(
    lots.map((lot) => toEventLotCard(ctx, lot, auction))
  );
}

/** Public query: a few other lots of the sale for the lot page. */
export const getMoreInSale = query({
  args: { auctionId: v.id("auctions") },
  returns: v.array(EventLotValidator),
  handler: getMoreInSaleHandler,
});
