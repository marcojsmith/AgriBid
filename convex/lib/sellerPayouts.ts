/**
 * Seller payouts (ADR 0021): what AgriBid owes a seller for a sold lot.
 *
 * Before the buyer's payment is confirmed the breakdown is worked out live
 * (the seller fees settled into `lotFees`, VAT at today's rate). When an admin
 * confirms the payment, or the deposit covers it, {@link createSellerPayout}
 * snapshots the amounts and the due date into `sellerPayouts`, so a later
 * change to a setting never moves a payout already owed.
 *
 * Must not import `lib/lotPayments` (that module calls into this one).
 */

import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  getSellerCommissionPct,
  getSellerPayoutDays,
} from "../admin/platformSettings";
import { getVatRateHandler } from "../admin/settings";
import { calculateSellerPayout, sellerPercentFee } from "./buyerTotal";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Seller fee rows read per lot; settlement writes one per seller fee. */
const FEE_ROWS_READ = 50;

/** The seller's payout on one lot, every amount in rand to the cent. */
export interface PayoutBreakdown {
  salePrice: number;
  commission: number;
  /** The commission as a fraction (0.08), when it is a single percentage. */
  commissionRate?: number;
  vatRatePct: number;
  vat: number;
  payout: number;
}

/**
 * The seller's commission on a sold lot, in this order:
 *
 * 1. The seller rows settlement wrote to the fee ledger (`lotFees`).
 * 2. The lot's own commission snapshot (`resolvedSellerCommissionPct`, set
 *    from the sale at assignment). Settlement charges it without writing a
 *    percentage row, so it is added to any fixed seller rows, exactly as the
 *    fee breakdown (`admin/fees.ts`) shows it.
 * 3. Only when neither exists (older lots), the admin's commission setting,
 *    which is what the Sell wizard promised. This last step is the one figure
 *    the ledger never recorded (ADR 0021).
 *
 * @param ctx - Query or mutation context
 * @param lot - The lot (its `_id`; the snapshot is read from the document)
 * @param salePrice - The hammer price
 * @returns The commission in rand and, for one percentage, its rate
 */
export async function sellerCommissionFor(
  ctx: QueryCtx,
  lot: Pick<Doc<"lots">, "_id">,
  salePrice: number
): Promise<{ commission: number; commissionRate?: number }> {
  // Seller-side rows only, so buyer rows can never crowd them out.
  const seller = await ctx.db
    .query("lotFees")
    .withIndex("by_lot_and_appliedTo", (q) =>
      q.eq("lotId", lot._id).eq("appliedTo", "seller")
    )
    .take(FEE_ROWS_READ);
  const fixed = seller.reduce((sum, row) => sum + row.calculatedAmount, 0);

  if (!seller.some((row) => row.feeType === "percentage")) {
    const snapshot = (await ctx.db.get("lots", lot._id))
      ?.resolvedSellerCommissionPct;
    if (snapshot !== undefined) {
      const commission =
        fixed + sellerPercentFee(salePrice, snapshot, "fraction");
      return seller.length === 0
        ? { commission, commissionRate: snapshot }
        : { commission };
    }
  }
  if (seller.length === 0) {
    const pct = await getSellerCommissionPct(ctx);
    return {
      commission: sellerPercentFee(salePrice, pct, "percent"),
      commissionRate: pct / 100,
    };
  }
  const only = seller.length === 1 ? seller[0] : undefined;
  return only?.feeType === "percentage"
    ? { commission: fixed, commissionRate: only.rate }
    : { commission: fixed };
}

/**
 * Works out a sold lot's payout now: sale price less the commission and VAT on
 * the commission (no VAT line on the sale price, ADR 0017).
 *
 * @param ctx - Query or mutation context
 * @param lot - The sold lot
 * @param salePrice - The hammer price (the payment's bid when there is one)
 * @returns The breakdown
 */
export async function livePayoutBreakdown(
  ctx: QueryCtx,
  lot: Pick<Doc<"lots">, "_id">,
  salePrice: number
): Promise<PayoutBreakdown> {
  const [{ commission, commissionRate }, { vatRatePct }] = await Promise.all([
    sellerCommissionFor(ctx, lot, salePrice),
    getVatRateHandler(ctx),
  ]);
  const amounts = calculateSellerPayout({ salePrice, commission, vatRatePct });
  return {
    ...amounts,
    ...(commissionRate !== undefined && { commissionRate }),
    vatRatePct,
  };
}

/**
 * The payout row of a lot, if any.
 *
 * @param ctx - Query or mutation context
 * @param lotId - The lot
 * @returns The row, or null
 */
export async function getSellerPayoutByLot(
  ctx: QueryCtx,
  lotId: Doc<"lots">["_id"]
): Promise<Doc<"sellerPayouts"> | null> {
  return await ctx.db
    .query("sellerPayouts")
    .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
    .first();
}

/**
 * Creates the payout a seller is owed once the buyer's payment is confirmed:
 * the breakdown at that moment and a due date `payout days` (setting, default
 * 7 calendar days) after the confirmation. Idempotent: an existing row for the
 * lot is returned untouched.
 *
 * @param ctx - Mutation context
 * @param payment - The confirmed payment
 * @param confirmedAt - When it was confirmed
 * @returns The payout row, or null when the lot no longer exists
 */
export async function createSellerPayout(
  ctx: MutationCtx,
  payment: Pick<Doc<"lotPayments">, "_id" | "lotId" | "sellerId" | "bid">,
  confirmedAt: number
): Promise<Doc<"sellerPayouts"> | null> {
  const existing = await getSellerPayoutByLot(ctx, payment.lotId);
  if (existing) return existing;
  const lot = await ctx.db.get("lots", payment.lotId);
  if (!lot) return null;

  const [breakdown, payoutDays] = await Promise.all([
    livePayoutBreakdown(ctx, lot, payment.bid),
    getSellerPayoutDays(ctx),
  ]);
  const id = await ctx.db.insert("sellerPayouts", {
    lotId: payment.lotId,
    paymentId: payment._id,
    sellerId: payment.sellerId,
    ...breakdown,
    status: "pending",
    confirmedAt,
    dueAt: confirmedAt + payoutDays * DAY_MS,
    createdAt: confirmedAt,
    updatedAt: confirmedAt,
  });
  return await ctx.db.get("sellerPayouts", id);
}
