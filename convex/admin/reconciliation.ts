/**
 * Admin reconciliation check (ADR 0046): for the lots sold in a date range,
 * where the fee ledger (`lotFees`), the buyer's payment and deposit credit and
 * the seller's payout disagree. It compares stored records only and changes
 * nothing.
 */

import { v, type Infer } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import { countUpTo } from "../admin_utils";
import { accountingRange, isDemoSale, pageSizeWithin } from "../lib/accounting";
import { requireAdmin } from "../lib/auth";
import { calculateSellerPayout } from "../lib/buyerTotal";
import { toCents } from "../lib/money";

/** The most sold lots one page checks. */
const PAGE_LIMIT = 100;
/** Ledger rows read per lot; a lot with more is reported, not part-checked. */
const FEE_ROWS_PER_LOT = 50;
/** The count of sold lots without a sale date stops here. */
const UNDATED_COUNT_LIMIT = 100;

const issueTypeValidator = v.union(
  /** A sold lot with no payment record. */
  v.literal("no_payment"),
  /** A sold lot with no fee ledger rows at all. */
  v.literal("no_ledger_rows"),
  /** Too many ledger rows to check. */
  v.literal("ledger_too_large"),
  /** A ledger row was charged on another price. */
  v.literal("ledger_price_differs"),
  /** The buyer's fee rows don't round to the payment's premium. */
  v.literal("premium_differs"),
  /** The seller's fee rows don't equal the payout's commission. */
  v.literal("commission_differs"),
  /** The payment's total is not bid + premium + VAT. */
  v.literal("payment_total_differs"),
  /** The payment's amount due is not total less the deposit credit. */
  v.literal("payment_due_differs"),
  /** The payment names a seller other than the lot's. */
  v.literal("payment_seller_differs"),
  /** The payment names a buyer other than the lot's winner. */
  v.literal("payment_buyer_differs"),
  /** The payment's deposit credit is not what the buyer's deposit shows. */
  v.literal("deposit_credit_differs"),
  /** A confirmed payment with no payout record. */
  v.literal("no_payout"),
  /** A payout with no confirmed payment behind it. */
  v.literal("payout_without_confirmed_payment"),
  /** The payout names another payment. */
  v.literal("payout_link_differs"),
  /** The payout names a seller other than the lot's. */
  v.literal("payout_seller_differs"),
  /** The payout's VAT is not its commission at its own stored rate. */
  v.literal("payout_vat_differs"),
  /** The payout was worked out on another price. */
  v.literal("payout_price_differs"),
  /** The payout is not sale price less commission and VAT. */
  v.literal("payout_total_differs")
);

/** The figures that disagree, in rand, named by where each came from. */
const amountFields = {
  ledger: v.optional(v.number()),
  payment: v.optional(v.number()),
  payout: v.optional(v.number()),
  /** The lot's own price, used when there is no payment. */
  lot: v.optional(v.number()),
  /** What the buyer's deposit shows as credited to this lot. */
  deposit: v.optional(v.number()),
  /** What the record's own lines add up to. */
  sum: v.optional(v.number()),
};

const IssueValidator = v.object({
  type: issueTypeValidator,
  lotId: v.id("lots"),
  lotTitle: v.string(),
  lotNumber: v.optional(v.number()),
  paymentReference: v.optional(v.string()),
  ...amountFields,
});

type Issue = Infer<typeof IssueValidator>;
type Finding = Omit<
  Issue,
  "lotId" | "lotTitle" | "lotNumber" | "paymentReference"
>;

/** A sold lot's money records. */
interface LotRecords {
  lot: Doc<"lots">;
  fees: Doc<"lotFees">[];
  payment: Doc<"lotPayments"> | null;
  payout: Doc<"sellerPayouts"> | null;
  /** The paying buyer's registration deposit. */
  deposit: Doc<"registrationDeposits"> | null;
}

/**
 * One side's ledger rows.
 *
 * @param fees - The lot's rows
 * @param side - Buyer or seller
 * @returns Their number and their sum in cents
 */
function ledgerSide(
  fees: Doc<"lotFees">[],
  side: "buyer" | "seller"
): { rows: number; cents: number } {
  const rows = fees.filter((fee) => fee.appliedTo === side);
  return {
    rows: rows.length,
    cents: rows.reduce((sum, row) => sum + toCents(row.calculatedAmount), 0),
  };
}

/**
 * What the buyer's deposit shows as credited to the paid lot, in cents. A
 * credit from before amounts were stored used the whole deposit, up to the
 * total.
 *
 * @param deposit - The buyer's deposit, if any
 * @param payment - The lot's payment
 * @returns Cents
 */
function creditedCents(
  deposit: Doc<"registrationDeposits"> | null,
  payment: Doc<"lotPayments">
): number {
  if (deposit?.creditedLotId !== payment.lotId) return 0;
  return toCents(
    deposit.creditedAmount ??
      Math.min(deposit.receivedAmount ?? deposit.amount, payment.total)
  );
}

/**
 * A showcase demo sale with no payment. Demo sales never produce one, and
 * imported ones have no ledger rows either.
 *
 * @param records - The lot and its records
 * @returns True for such a sale
 */
function isUnpaidDemoSale(records: LotRecords): boolean {
  return !records.payment && isDemoSale(records.lot, null);
}

/**
 * Where a sold lot's records disagree.
 *
 * @param records - The lot and its records
 * @returns The findings, in the order above
 */
function compare(records: LotRecords): Finding[] {
  const { lot, fees, payment, payout, deposit } = records;
  const demo = isUnpaidDemoSale(records);
  const findings: Finding[] = [];
  // The price the other records are held against.
  const price = payment?.bid ?? lot.currentPrice;
  const priceFrom = payment ? { payment: price } : { lot: price };

  if (!payment && !demo) {
    findings.push({ type: "no_payment" });
  }

  const ledgerReadable = fees.length > 0 && fees.length <= FEE_ROWS_PER_LOT;
  if (fees.length === 0 && !demo) findings.push({ type: "no_ledger_rows" });
  if (fees.length > FEE_ROWS_PER_LOT) {
    findings.push({ type: "ledger_too_large" });
  }

  if (ledgerReadable) {
    const other = fees.find((fee) => toCents(fee.salePrice) !== toCents(price));
    if (other) {
      findings.push({
        type: "ledger_price_differs",
        ledger: other.salePrice,
        ...priceFrom,
      });
    }
    if (payment) {
      // The premium is the ledger's sum rounded to whole rand (ADR 0017), and
      // each ledger row is itself rounded to the cent: allow exactly that.
      const buyer = ledgerSide(fees, "buyer");
      const allowed = 50 + Math.floor(buyer.rows / 2);
      if (Math.abs(toCents(payment.premium) - buyer.cents) > allowed) {
        findings.push({
          type: "premium_differs",
          ledger: buyer.cents / 100,
          payment: payment.premium,
        });
      }
    }
    if (payout) {
      const seller = ledgerSide(fees, "seller");
      if (seller.cents !== toCents(payout.commission)) {
        findings.push({
          type: "commission_differs",
          ledger: seller.cents / 100,
          payout: payout.commission,
        });
      }
    }
  }

  if (payment) {
    const lines =
      toCents(payment.bid) + toCents(payment.premium) + toCents(payment.vat);
    if (toCents(payment.total) !== lines) {
      findings.push({
        type: "payment_total_differs",
        payment: payment.total,
        sum: lines / 100,
      });
    }
    const due = toCents(payment.total) - toCents(payment.depositCredit);
    if (toCents(payment.amountDue) !== due) {
      findings.push({
        type: "payment_due_differs",
        payment: payment.amountDue,
        sum: due / 100,
      });
    }
    if (payment.sellerId !== lot.sellerId) {
      findings.push({ type: "payment_seller_differs" });
    }
    if (payment.buyerId !== lot.winnerId) {
      findings.push({ type: "payment_buyer_differs" });
    }
    const credit = creditedCents(deposit, payment);
    if (toCents(payment.depositCredit) !== credit) {
      findings.push({
        type: "deposit_credit_differs",
        payment: payment.depositCredit,
        deposit: credit / 100,
      });
    }
    if (payment.status === "confirmed" && !payout) {
      findings.push({ type: "no_payout" });
    }
  }

  if (payout) {
    if (payment?.status !== "confirmed") {
      findings.push({
        type: "payout_without_confirmed_payment",
        payout: payout.payout,
      });
    }
    if (payment && payout.paymentId !== payment._id) {
      findings.push({ type: "payout_link_differs" });
    }
    if (payout.sellerId !== lot.sellerId) {
      findings.push({ type: "payout_seller_differs" });
    }
    const { vat } = calculateSellerPayout(payout);
    if (toCents(payout.vat) !== toCents(vat)) {
      findings.push({
        type: "payout_vat_differs",
        payout: payout.vat,
        sum: vat,
      });
    }
    if (toCents(payout.salePrice) !== toCents(price)) {
      findings.push({
        type: "payout_price_differs",
        payout: payout.salePrice,
        ...(payment ? { payment: price } : { lot: price }),
      });
    }
    const left =
      toCents(payout.salePrice) -
      toCents(payout.commission) -
      toCents(payout.vat);
    if (toCents(payout.payout) !== left) {
      findings.push({
        type: "payout_total_differs",
        payout: payout.payout,
        sum: left / 100,
      });
    }
  }
  return findings;
}

/**
 * Reads one sold lot's money records.
 *
 * @param ctx - Query context
 * @param lot - The lot
 * @returns The records
 */
async function readRecords(
  ctx: QueryCtx,
  lot: Doc<"lots">
): Promise<LotRecords> {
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
  // A buyer has one deposit; `first` so bad data can't break the report.
  const deposit = payment
    ? await ctx.db
        .query("registrationDeposits")
        .withIndex("by_userId", (q) => q.eq("userId", payment.buyerId))
        .first()
    : null;
  return { lot, fees, payment, payout, deposit };
}

/**
 * Admin: checks the lots sold (`settledAt`) on the South African days `from` to
 * `to`, oldest first, a page at a time: call again with `continueCursor` until
 * `isDone`. Showcase demo sales never have a payment, so a missing payment or
 * ledger there is counted (`demoLotsWithoutPayment`) rather than reported.
 * `undatedSoldLots` counts
 * sold lots with no sale date, which no range can include.
 */
export const checkReconciliation = query({
  args: {
    from: v.string(),
    to: v.string(),
    cursor: v.union(v.string(), v.null()),
    pageSize: v.optional(v.number()),
  },
  returns: v.object({
    lotsChecked: v.number(),
    demoLotsWithoutPayment: v.number(),
    issues: v.array(IssueValidator),
    undatedSoldLots: v.object({ count: v.number(), capped: v.boolean() }),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { start, end } = accountingRange(args.from, args.to);
    const page = await ctx.db
      .query("lots")
      .withIndex("by_status_settledAt", (q) =>
        q.eq("status", "sold").gte("settledAt", start).lt("settledAt", end)
      )
      .paginate({
        cursor: args.cursor,
        numItems: pageSizeWithin(args.pageSize, PAGE_LIMIT),
      });
    const [records, undatedSoldLots] = await Promise.all([
      Promise.all(page.page.map((lot) => readRecords(ctx, lot))),
      countUpTo(
        ctx.db
          .query("lots")
          .withIndex("by_status_settledAt", (q) =>
            q.eq("status", "sold").eq("settledAt", undefined)
          ),
        UNDATED_COUNT_LIMIT
      ),
    ]);
    const issues: Issue[] = records.flatMap((record) =>
      compare(record).map((finding) => ({
        ...finding,
        lotId: record.lot._id,
        lotTitle: record.lot.title,
        ...(record.lot.lotNumber !== undefined && {
          lotNumber: record.lot.lotNumber,
        }),
        ...(record.payment && {
          paymentReference: record.payment.reference,
        }),
      }))
    );
    return {
      lotsChecked: records.length,
      demoLotsWithoutPayment: records.filter(isUnpaidDemoSale).length,
      issues,
      undatedSoldLots,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
