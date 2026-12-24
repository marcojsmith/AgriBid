/**
 * Admin Today (AD2): four admin-only reads behind the dashboard. Every read
 * is bounded (`take`, never an unbounded `collect`) and index-driven. They
 * return ids, counts, timestamps and lot or sale titles only: no bank
 * details, addresses, phone numbers, documents or personal details.
 *
 * Counts are bounded reads, not counters (ADR 0025): a queue that reaches its
 * limit reports `capped`, and the screen shows `${count}+` (the limit is 500
 * for queues, 2000 for bids). Time-dependent rules read the clock, so a client
 * that keeps the result on screen across a boundary (SAST midnight, a close
 * time) passes a changing `tick` to read again; the value is ignored.
 *
 * The live section is split between `getLiveNow` (sales and lots) and
 * `getBidsToday` (bids and the busiest lots). A bid may also update a lot.
 */

import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import { resolveSizedUrl } from "../lib/photoViews";
import { requireAdmin } from "../lib/auth";
import { comparisonPeriods, sastDayStart } from "../lib/dashboardPeriods";
import { readQueueSafely, sortQueues } from "../lib/dashboardQueues";
import { collectImageRefs } from "../lib/lotSpecs";
import { readFees, readRegistrations, readSales } from "./dashboardBusiness";
import { QUEUE_READERS } from "./dashboardReaders";
import { lotCloseTime } from "../lib/lotClose";

/** Most already-started sales examined before choosing candidates. */
const LIVE_STARTED_SCAN = 100;
/** Lots evaluated per sale, with one extra to detect truncation. */
const LIVE_LOTS_PER_SALE = 50;
/** Most bids read for today's count and ranking (the newest). */
const BIDS_TODAY_LIMIT = 2000;
/** Most busy lots looked at to find the two open ones. */
const TOP_LOT_CANDIDATES = 25;

const queueKeyValidator = v.union(
  v.literal("lotReview"),
  v.literal("draftSales"),
  v.literal("buyerPayments"),
  v.literal("sellerPayouts"),
  v.literal("depositClaims"),
  v.literal("depositRefunds"),
  v.literal("buyerDocuments"),
  v.literal("sellerBios"),
  v.literal("lotReports"),
  v.literal("sellerReports"),
  v.literal("supportTickets"),
  v.literal("transportQuotes"),
  v.literal("latePayments")
);

const queueSummaryValidator = v.object({
  key: queueKeyValidator,
  count: v.number(),
  capped: v.boolean(),
  oldestAt: v.union(v.number(), v.null()),
  oldestDueAt: v.union(v.number(), v.null()),
  overdueCount: v.number(),
  dueTodayCount: v.number(),
  legacyUntimed: v.optional(v.number()),
  readinessUnchecked: v.optional(v.boolean()),
  blocked: v.optional(v.number()),
});

const boundedCountValidator = v.object({
  count: v.number(),
  capped: v.boolean(),
});

/**
 * Admin: the "Needs you" rows. Every queue appears with its count (a known
 * zero is a row with count 0); a queue whose read failed is left out and named
 * in `unavailable`, never shown as 0. Rows are ordered overdue first (oldest
 * deadline first), then due today, then waiting work, then known zeros.
 * `allClear` is true only when every queue was read, is uncapped, is zero and
 * has nothing blocked.
 */
export const getTodayQueues = query({
  args: { tick: v.optional(v.number()) },
  returns: v.object({
    queues: v.array(queueSummaryValidator),
    unavailable: v.array(queueKeyValidator),
    allClear: v.boolean(),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const results = await Promise.all(
      QUEUE_READERS.map(
        async ({ key, read }) =>
          [key, await readQueueSafely(key, () => read(ctx, now))] as const
      )
    );
    const queues = sortQueues(
      results.flatMap(([, row]) => (row === null ? [] : [row]))
    );
    const unavailable = results.flatMap(([key, row]) =>
      row === null ? [key] : []
    );
    return {
      queues,
      unavailable,
      allClear:
        unavailable.length === 0 &&
        queues.every((q) => q.count === 0 && !q.capped && !q.blocked),
    };
  },
});

/**
 * Whether a lot is open for bidding now, and when it closes.
 *
 * @param lot - The lot
 * @param sale - Its sale
 * @param now - The clock (ms)
 * @returns The lot's close time, or null when it is not open
 */
function openCloseTime(
  lot: Doc<"lots">,
  sale: Doc<"auctions">,
  now: number
): number | null {
  if (lot.status !== "assigned") return null;
  const closesAt = lotCloseTime(lot, sale);
  return closesAt > now ? closesAt : null;
}

/**
 * The next close and open-lot count of one live sale.
 *
 * @param ctx - Query context
 * @param sale - A published sale that has opened
 * @param now - The clock (ms)
 * @returns The summary, or null when no lot is still open and none is unscanned
 */
async function liveSaleSummary(
  ctx: QueryCtx,
  sale: Doc<"auctions">,
  now: number
) {
  const lots = await ctx.db
    .query("lots")
    .withIndex("by_status_auctionId", (q) =>
      q.eq("status", "assigned").eq("auctionId", sale._id)
    )
    .take(LIVE_LOTS_PER_SALE + 1);
  const closes = lots.slice(0, LIVE_LOTS_PER_SALE).flatMap((lot) => {
    const closesAt = openCloseTime(lot, sale, now);
    return closesAt === null ? [] : [closesAt];
  });
  const uncertain = lots.length > LIVE_LOTS_PER_SALE;
  if (closes.length === 0 && !uncertain) return null;
  return {
    auctionId: sale._id,
    title: sale.title,
    openLots: closes.length,
    openLotsCapped: lots.length > LIVE_LOTS_PER_SALE,
    closesAt: uncertain ? null : Math.min(...closes),
    ...(uncertain ? { closeUncertain: true } : {}),
  };
}

/**
 * Admin: the two sales closing soonest, by the next close of any lot still
 * open. A capped lot scan reports an uncertain close and is ranked after
 * confirmed closes. `salesCapped` reports any incomplete selection.
 */
export const getLiveNow = query({
  args: { tick: v.optional(v.number()) },
  returns: v.object({
    closingSoon: v.array(
      v.object({
        auctionId: v.id("auctions"),
        title: v.string(),
        openLots: v.number(),
        openLotsCapped: v.boolean(),
        closesAt: v.union(v.number(), v.null()),
        closeUncertain: v.optional(v.boolean()),
      })
    ),
    salesCapped: v.optional(v.boolean()),
    nextOpeningAt: v.optional(v.number()),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const [started, nextOpening] = await Promise.all([
      ctx.db
        .query("auctions")
        .withIndex("by_status_startTime", (q) =>
          q.eq("status", "published").lte("startTime", now)
        )
        .order("desc")
        .take(LIVE_STARTED_SCAN + 1),
      ctx.db
        .query("auctions")
        .withIndex("by_status_startTime", (q) =>
          q.eq("status", "published").gt("startTime", now)
        )
        .first(),
    ]);
    const summaries = await Promise.all(
      started
        .slice(0, LIVE_STARTED_SCAN)
        .map((sale) => liveSaleSummary(ctx, sale, now))
    );
    const salesCapped =
      started.length > LIVE_STARTED_SCAN ||
      summaries.some((summary) => summary?.closeUncertain === true);
    const closingSoon = summaries
      .flatMap((summary) => (summary === null ? [] : [summary]))
      .sort((a, b) => {
        if (a.closesAt === null) return b.closesAt === null ? 0 : 1;
        if (b.closesAt === null) return -1;
        return a.closesAt - b.closesAt;
      })
      .slice(0, 2);
    return {
      closingSoon,
      ...(salesCapped ? { salesCapped: true } : {}),
      ...(nextOpening ? { nextOpeningAt: nextOpening.startTime } : {}),
    };
  },
});

/**
 * Admin: bids today (SAST day, valid bids only) and the two open lots with the
 * most bids today. Reads the newest {@link BIDS_TODAY_LIMIT} bids of the day;
 * past that `capped` is true, the count is a floor and the ranking covers the
 * newest bids only.
 */
export const getBidsToday = query({
  args: { tick: v.optional(v.number()) },
  returns: v.object({
    bidsToday: boundedCountValidator,
    topLots: v.array(
      v.object({
        lotId: v.id("lots"),
        title: v.string(),
        thumbnail: v.union(v.string(), v.null()),
        bidsToday: v.number(),
      })
    ),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const bids = await ctx.db
      .query("bids")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", sastDayStart(now)))
      .order("desc")
      .take(BIDS_TODAY_LIMIT + 1);
    const counted = bids
      .slice(0, BIDS_TODAY_LIMIT)
      .filter((bid) => bid.status !== "voided");
    const perLot = new Map<Id<"lots">, number>();
    for (const bid of counted) {
      perLot.set(bid.lotId, (perLot.get(bid.lotId) ?? 0) + 1);
    }
    const busiest = [...perLot]
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP_LOT_CANDIDATES);
    const topLots: {
      lotId: Id<"lots">;
      title: string;
      thumbnail: string | null;
      bidsToday: number;
    }[] = [];
    for (const [lotId, bidsToday] of busiest) {
      if (topLots.length === 2) break;
      const lot = await ctx.db.get("lots", lotId);
      const sale = lot?.auctionId
        ? await ctx.db.get("auctions", lot.auctionId)
        : null;
      if (!lot || !sale || openCloseTime(lot, sale, now) === null) {
        continue;
      }
      topLots.push({
        lotId,
        title: lot.title,
        thumbnail:
          (await resolveSizedUrl(
            ctx.storage,
            lot,
            collectImageRefs(lot.images)[0],
            "thumb"
          )) ?? null,
        bidsToday,
      });
    }
    return {
      bidsToday: {
        count: counted.length,
        capped: bids.length > BIDS_TODAY_LIMIT,
      },
      topLots,
    };
  },
});

const periodValidator = v.object({ from: v.number(), to: v.number() });

const registrationFiguresValidator = v.union(
  v.object({ count: v.number(), capped: v.boolean() }),
  v.null()
);

const salesFiguresValidator = v.object({
  soldValue: v.number(),
  lotsSold: v.number(),
  /** Lots settled in the period whose current status remains unsold. */
  lotsStillUnsold: v.number(),
  /** True when a period had more lots than were read: the figures are floors. */
  capped: v.boolean(),
});

const feeFiguresValidator = v.object({
  /** Buyer fees (the premium) as stored in the settlement ledger, in rand. */
  buyerFees: v.number(),
  /** Seller fees (the commission) as stored in the settlement ledger, in rand. */
  sellerFees: v.number(),
  /** AgriBid fee income before VAT: buyerFees + sellerFees. */
  total: v.number(),
  /** VAT on the buyer fees: the sum of the buyer payment records that exist. */
  vatOnBuyerFees: v.number(),
  /** VAT on the seller fees: the sum of the seller payout records that exist. */
  vatOnSellerFees: v.number(),
  /** Sold lots with no fee row in the ledger (older settlements). */
  lotsMissingFees: v.number(),
  /** Sold lots with no buyer payment record, so no buyer VAT in the sum. */
  lotsMissingBuyerVat: v.number(),
  /** Sold lots with no seller payout record, so no seller VAT in the sum. */
  lotsMissingSellerVat: v.number(),
});

/**
 * Admin: the business section of Today. This month so far against last month
 * up to the same SAST day and time (or its end, when it is shorter): sold
 * value and lots sold at final settlement, lots still unsold, and fee income with
 * VAT shown apart. The current month is read with no upper bound, so a lot that
 * settles later re-runs the query; `period.current.to` is the displayed
 * cutoff. Fees are `{ available: false }` when a period has more sold lots
 * than the bounded read covers or a ledger exceeds its per-lot limit. First-time
 * registrations are counted by `registrationClearedAt`; a period that starts
 * before that was completely recorded is null, never zero. The last
 * month's cutoff moves with the clock, so the screen passes a changing `tick`.
 */
export const getBusinessComparison = query({
  args: { tick: v.optional(v.number()) },
  returns: v.object({
    period: v.object({ current: periodValidator, previous: periodValidator }),
    sales: v.object({
      current: salesFiguresValidator,
      previous: salesFiguresValidator,
    }),
    fees: v.union(
      v.object({ available: v.literal(false) }),
      v.object({
        available: v.literal(true),
        current: feeFiguresValidator,
        previous: feeFiguresValidator,
      })
    ),
    registrations: v.object({
      current: registrationFiguresValidator,
      previous: registrationFiguresValidator,
    }),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const period = comparisonPeriods(Date.now());
    const [current, previous, registrations] = await Promise.all([
      readSales(ctx, period.current, true),
      readSales(ctx, period.previous, false),
      readRegistrations(ctx, period),
    ]);
    const sales = { current: current.figures, previous: previous.figures };
    // A cut-off sold read would make the fee sums floors: say unavailable.
    if (current.soldCapped || previous.soldCapped) {
      return {
        period,
        sales,
        fees: { available: false as const },
        registrations,
      };
    }
    const [currentFees, previousFees] = await Promise.all([
      readFees(ctx, current.soldLots),
      readFees(ctx, previous.soldLots),
    ]);
    if (currentFees === null || previousFees === null) {
      return {
        period,
        sales,
        fees: { available: false as const },
        registrations,
      };
    }
    return {
      period,
      sales,
      fees: {
        available: true as const,
        current: currentFees,
        previous: previousFees,
      },
      registrations,
    };
  },
});
