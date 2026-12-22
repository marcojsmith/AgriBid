/**
 * The bounded reads behind the admin Today business section: sold value and
 * lot outcomes at final settlement, and AgriBid fee income from the stored
 * ledger. Nothing here is recomputed from today's percentages, and nothing
 * returns personal data.
 */

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { REGISTRATION_TRACKING_SINCE_KEY } from "../constants";
import type { Period } from "../lib/dashboardPeriods";

/** Sold lots read per period; each needs a fee, payment and payout read. */
export const SOLD_LOT_LIMIT = 100;
/** Unsold lots read per period (a count only). */
export const UNSOLD_LOT_LIMIT = 200;
/** Fee rows read for one lot. */
const FEE_ROWS_PER_LOT = 20;
/** First-time registrations counted per period. */
export const REGISTRATION_LIMIT = 500;

/** First-time registrations in one period; null when it is not fully recorded. */
export type RegistrationFigures = { count: number; capped: boolean } | null;

/** Sales figures for one period. */
export interface SalesFigures {
  soldValue: number;
  lotsSold: number;
  lotsStillUnsold: number;
  /** True when more lots existed than were read: the figures are floors. */
  capped: boolean;
}

/** Fee income for one period. */
export interface FeeFigures {
  buyerFees: number;
  sellerFees: number;
  total: number;
  vatOnBuyerFees: number;
  vatOnSellerFees: number;
  lotsMissingFees: number;
  lotsMissingBuyerVat: number;
  lotsMissingSellerVat: number;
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
 * Sold value and counts of lots settled in one period. The unsold count only
 * includes lots still in that status; relisting removes them from this figure.
 *
 * The period that is still running is read with no upper bound. A settlement
 * writes `settledAt` as "now", so it can only land at or after the time of the
 * read; a range that stopped at the read's own `now` would not include it, and
 * the live query would never re-run for it.
 *
 * @param ctx - Query context
 * @param period - The period
 * @param openEnded - True for the period still running (no upper bound)
 * @returns The figures, the sold lots, and whether the sold read was cut off
 */
export async function readSales(
  ctx: QueryCtx,
  period: Period,
  openEnded: boolean
): Promise<{
  figures: SalesFigures;
  soldLots: Doc<"lots">[];
  soldCapped: boolean;
}> {
  const settledIn = (status: "sold" | "unsold") =>
    ctx.db.query("lots").withIndex("by_status_settledAt", (q) => {
      const from = q.eq("status", status).gte("settledAt", period.from);
      return openEnded ? from : from.lte("settledAt", period.to);
    });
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
      lotsStillUnsold: Math.min(unsold.length, UNSOLD_LOT_LIMIT),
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
 * seller fees. Each side adds the VAT records it has and counts the lots it
 * lacks one for, so neither figure is estimated. No VAT on the bid is
 * included.
 *
 * @param ctx - Query context
 * @param soldLots - The lots sold in the period
 * @returns The fee figures, or null if a ledger exceeds the read limit
 */
export async function readFees(
  ctx: QueryCtx,
  soldLots: readonly Doc<"lots">[]
): Promise<FeeFigures | null> {
  const perLot = await Promise.all(
    soldLots.map(async (lot) => {
      const [fees, payment, payout] = await Promise.all([
        ctx.db
          .query("lotFees")
          .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
          .take(FEE_ROWS_PER_LOT + 1),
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
  if (perLot.some(({ fees }) => fees.length > FEE_ROWS_PER_LOT)) return null;
  let buyerFees = 0;
  let sellerFees = 0;
  let vatOnBuyerFees = 0;
  let vatOnSellerFees = 0;
  let lotsMissingFees = 0;
  let lotsMissingBuyerVat = 0;
  let lotsMissingSellerVat = 0;
  for (const { fees, payment, payout } of perLot) {
    if (fees.length === 0) lotsMissingFees++;
    for (const fee of fees) {
      if (fee.appliedTo === "buyer") buyerFees += fee.calculatedAmount;
      else sellerFees += fee.calculatedAmount;
    }
    if (payment) vatOnBuyerFees += payment.vat;
    else lotsMissingBuyerVat++;
    if (payout) vatOnSellerFees += payout.vat;
    else lotsMissingSellerVat++;
  }
  return {
    buyerFees: toCents(buyerFees),
    sellerFees: toCents(sellerFees),
    total: toCents(buyerFees + sellerFees),
    vatOnBuyerFees: toCents(vatOnBuyerFees),
    vatOnSellerFees: toCents(vatOnSellerFees),
    lotsMissingFees,
    lotsMissingBuyerVat,
    lotsMissingSellerVat,
  };
}

/**
 * First-time registrations in each period, by `registrationClearedAt`. A period
 * that starts before tracking was complete is null: it cannot be known, so it
 * is not reported as a number. The running period has no upper bound, as in
 * {@link readSales}.
 *
 * @param ctx - Query context
 * @param periods - The two periods
 * @param periods.current - The period still running
 * @param periods.previous - The finished comparison period
 * @returns The figures
 */
export async function readRegistrations(
  ctx: QueryCtx,
  periods: { current: Period; previous: Period }
): Promise<{ current: RegistrationFigures; previous: RegistrationFigures }> {
  const marker = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", REGISTRATION_TRACKING_SINCE_KEY))
    .unique();
  const since = typeof marker?.value === "number" ? marker.value : null;
  const count = async (
    period: Period,
    openEnded: boolean
  ): Promise<RegistrationFigures> => {
    if (since === null || period.from < since) return null;
    const rows = await ctx.db
      .query("profiles")
      .withIndex("by_registrationClearedAt", (q) => {
        const from = q.gte("registrationClearedAt", period.from);
        return openEnded ? from : from.lt("registrationClearedAt", period.to);
      })
      .take(REGISTRATION_LIMIT + 1);
    return {
      count: Math.min(rows.length, REGISTRATION_LIMIT),
      capped: rows.length > REGISTRATION_LIMIT,
    };
  };
  const [current, previous] = await Promise.all([
    count(periods.current, true),
    count(periods.previous, false),
  ]);
  return { current, previous };
}
