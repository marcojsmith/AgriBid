/**
 * Admin Today (AD2): three admin-only reads behind the dashboard. Every read
 * is bounded (`take`, never an unbounded `collect`) and index-driven. They
 * return ids, counts, timestamps and lot or sale titles only: no bank
 * details, addresses, phone numbers, documents or personal details.
 *
 * Counts are bounded reads, not counters (ADR 0025): a queue that reaches its
 * limit reports `capped`, shown as "500+". Time-dependent rules read the
 * clock, so a client that keeps the result on screen across a boundary (SAST
 * midnight, a close time) passes a changing `tick` to read again; the value is
 * ignored.
 */

import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import { MAX_SALE_LOTS } from "../constants";
import { resolveUrlCached } from "../image_cache";
import { requireAdmin } from "../lib/auth";
import {
  comparisonPeriods,
  sastDayStart,
  type Period,
} from "../lib/dashboardPeriods";
import { readQueueSafely, sortQueues } from "../lib/dashboardQueues";
import { collectImageRefs } from "../lib/lotSpecs";
import { QUEUE_READERS } from "./dashboardReaders";

/** Published sales read to find the ones closing soonest. */
const LIVE_SALE_SCAN = 12;
/** A sale that ended longer ago than this is no longer closing. */
const LIVE_SALE_GRACE_MS = 60 * 60 * 1000;
/** Most bids read for today's count and ranking. */
const BIDS_TODAY_LIMIT = 2000;
/** Most busy lots looked at to find the two open ones. */
const TOP_LOT_CANDIDATES = 25;
/** Sold lots read per period; each needs a fee, payment and payout read. */
const SOLD_LOT_LIMIT = 300;
/** Unsold lots read per period (a count only). */
const UNSOLD_LOT_LIMIT = 500;
/** Fee rows read for one lot. */
const FEE_ROWS_PER_LOT = 20;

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
 * `allClear` is true only when every queue was read and all are zero.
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
      allClear: unavailable.length === 0 && queues.every((q) => q.count === 0),
    };
  },
});

/**
 * Whether a lot is open for bidding now, and when it closes.
 *
 * @param lot - The lot
 * @param saleEnd - Its sale's end time
 * @param now - The clock (ms)
 * @returns The lot's close time, or null when it is not open
 */
function openCloseTime(
  lot: Doc<"lots">,
  saleEnd: number,
  now: number
): number | null {
  if (lot.status !== "assigned") return null;
  const closesAt = lot.extendedEndTime ?? saleEnd;
  return closesAt > now ? closesAt : null;
}

/**
 * The next close and open-lot count of one live sale.
 *
 * @param ctx - Query context
 * @param sale - A published sale that has opened
 * @param now - The clock (ms)
 * @returns The summary, or null when no lot is still open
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
    .take(MAX_SALE_LOTS + 1);
  const closes = lots.slice(0, MAX_SALE_LOTS).flatMap((lot) => {
    const closesAt = openCloseTime(lot, sale.endTime, now);
    return closesAt === null ? [] : [closesAt];
  });
  if (closes.length === 0) return null;
  return {
    auctionId: sale._id,
    title: sale.title,
    openLots: closes.length,
    openLotsCapped: lots.length > MAX_SALE_LOTS,
    closesAt: Math.min(...closes),
  };
}

/**
 * Admin: the live section of Today. The two sales closing soonest (the next
 * close of any lot still open, so a soft-closed lot keeps its sale open), bids
 * today (SAST day, valid bids only) and the two open lots with the most bids
 * today. Bounded: bids are counted up to 2000 (`capped`).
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
        closesAt: v.number(),
      })
    ),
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
    const [sales, bids] = await Promise.all([
      ctx.db
        .query("auctions")
        .withIndex("by_status_endTime", (q) =>
          q.eq("status", "published").gte("endTime", now - LIVE_SALE_GRACE_MS)
        )
        .take(LIVE_SALE_SCAN),
      ctx.db
        .query("bids")
        .withIndex("by_timestamp", (q) => q.gte("timestamp", sastDayStart(now)))
        .take(BIDS_TODAY_LIMIT + 1),
    ]);

    const summaries = await Promise.all(
      sales
        .filter((sale) => sale.startTime <= now)
        .map((sale) => liveSaleSummary(ctx, sale, now))
    );
    const closingSoon = summaries
      .flatMap((summary) => (summary === null ? [] : [summary]))
      .sort((a, b) => a.closesAt - b.closesAt)
      .slice(0, 2);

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
      if (!lot || !sale || openCloseTime(lot, sale.endTime, now) === null) {
        continue;
      }
      topLots.push({
        lotId,
        title: lot.title,
        thumbnail:
          (await resolveUrlCached(
            ctx.storage,
            collectImageRefs(lot.images)[0]
          )) ?? null,
        bidsToday,
      });
    }

    return {
      closingSoon,
      bidsToday: {
        count: counted.length,
        capped: bids.length > BIDS_TODAY_LIMIT,
      },
      topLots,
    };
  },
});

const periodValidator = v.object({ from: v.number(), to: v.number() });

const salesFiguresValidator = v.object({
  soldValue: v.number(),
  lotsSold: v.number(),
  lotsUnsold: v.number(),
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
  /** VAT charged on the buyer fees, from the buyer's payment record. */
  vatOnBuyerFees: v.number(),
  /** VAT charged on the seller fees, from the seller's payout record. */
  vatOnSellerFees: v.number(),
  /** Sold lots with no fee row in the ledger (older settlements). */
  lotsMissingFees: v.number(),
  /** Sold lots without both VAT figures (payment not confirmed yet, or older). */
  lotsMissingVat: v.number(),
});

/** Figures that need no VAT or fee reads, for one period. */
interface SalesFigures {
  soldValue: number;
  lotsSold: number;
  lotsUnsold: number;
  capped: boolean;
}

/** Fee income for one period. */
interface FeeFigures {
  buyerFees: number;
  sellerFees: number;
  total: number;
  vatOnBuyerFees: number;
  vatOnSellerFees: number;
  lotsMissingFees: number;
  lotsMissingVat: number;
}

/**
 * Rounds a rand figure to cents.
 *
 * @param value - Rand
 * @returns Rand, to the cent
 */
function toCents(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Sold value and lot outcomes of one period, counted at final settlement
 * (`settledAt` of a sold or unsold lot; a lot under consideration is not yet
 * an outcome).
 *
 * @param ctx - Query context
 * @param period - The period
 * @returns The figures and the sold lots, plus whether the sold read was cut off
 */
async function readSales(
  ctx: QueryCtx,
  period: Period
): Promise<{
  figures: SalesFigures;
  soldLots: Doc<"lots">[];
  soldCapped: boolean;
}> {
  const settledIn = (status: "sold" | "unsold") =>
    ctx.db
      .query("lots")
      .withIndex("by_status_settledAt", (q) =>
        q
          .eq("status", status)
          .gte("settledAt", period.from)
          .lte("settledAt", period.to)
      );
  const [sold, unsold] = await Promise.all([
    settledIn("sold").take(SOLD_LOT_LIMIT + 1),
    settledIn("unsold").take(UNSOLD_LOT_LIMIT + 1),
  ]);
  const soldCapped = sold.length > SOLD_LOT_LIMIT;
  const soldLots = sold.slice(0, SOLD_LOT_LIMIT);
  return {
    figures: {
      soldValue: soldLots.reduce((sum, lot) => sum + lot.currentPrice, 0),
      lotsSold: soldLots.length,
      lotsUnsold: Math.min(unsold.length, UNSOLD_LOT_LIMIT),
      capped: soldCapped || unsold.length > UNSOLD_LOT_LIMIT,
    },
    soldLots,
    soldCapped,
  };
}

/**
 * AgriBid fee income of the lots sold in a period, from the stored rows only:
 * the settlement ledger (`lotFees`) for the fees, the buyer's payment record
 * for VAT on the buyer fees and the seller's payout record for VAT on the
 * seller fees. Nothing is recomputed from today's percentages, and no VAT on
 * the bid is included.
 *
 * @param ctx - Query context
 * @param soldLots - The lots sold in the period
 * @returns The fee figures
 */
async function readFees(
  ctx: QueryCtx,
  soldLots: readonly Doc<"lots">[]
): Promise<FeeFigures> {
  const perLot = await Promise.all(
    soldLots.map(async (lot) => {
      const [fees, payment, payout] = await Promise.all([
        ctx.db
          .query("lotFees")
          .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
          .take(FEE_ROWS_PER_LOT),
        ctx.db
          .query("lotPayments")
          .withIndex("by_lotId", (q) => q.eq("lotId", lot._id))
          .first(),
        ctx.db
          .query("sellerPayouts")
          .withIndex("by_lotId", (q) => q.eq("lotId", lot._id))
          .first(),
      ]);
      return { fees, payment, payout };
    })
  );
  let buyerFees = 0;
  let sellerFees = 0;
  let vatOnBuyerFees = 0;
  let vatOnSellerFees = 0;
  let lotsMissingFees = 0;
  let lotsMissingVat = 0;
  for (const { fees, payment, payout } of perLot) {
    if (fees.length === 0) lotsMissingFees++;
    for (const fee of fees) {
      if (fee.appliedTo === "buyer") buyerFees += fee.calculatedAmount;
      else sellerFees += fee.calculatedAmount;
    }
    if (payment) vatOnBuyerFees += payment.vat;
    if (payout) vatOnSellerFees += payout.vat;
    if (!payment || !payout) lotsMissingVat++;
  }
  return {
    buyerFees: toCents(buyerFees),
    sellerFees: toCents(sellerFees),
    total: toCents(buyerFees + sellerFees),
    vatOnBuyerFees: toCents(vatOnBuyerFees),
    vatOnSellerFees: toCents(vatOnSellerFees),
    lotsMissingFees,
    lotsMissingVat,
  };
}

/**
 * Admin: the business section of Today. This month so far against last month
 * up to the same SAST day and time (or its end, when it is shorter): sold
 * value, lots sold and unsold at final settlement, and AgriBid fee income with
 * VAT shown apart. Fees are `{ available: false }` when a period has more sold
 * lots than the bounded read covers (a floor would mislead). First-time
 * registrations are `{ available: false }`: no date records when a
 * registration first cleared, so it cannot be read without a scan.
 */
export const getBusinessComparison = query({
  args: {},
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
    registrations: v.object({ available: v.literal(false) }),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const period = comparisonPeriods(Date.now());
    const [current, previous] = await Promise.all([
      readSales(ctx, period.current),
      readSales(ctx, period.previous),
    ]);
    const sales = { current: current.figures, previous: previous.figures };
    const registrations = { available: false as const };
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
