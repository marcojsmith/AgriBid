/**
 * The seller's statement for one of their payouts (ADR 0048): hammer price,
 * commission, VAT on the commission and the net paid, as stored on the
 * `sellerPayouts` row. It is a statement, not a tax document. Owner only; the
 * one person it names is that owner, and nothing here identifies the buyer.
 */

import { v, type Infer } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import {
  AUCTION_SELLER_FEE_NAME,
  PLATFORM_SELLER_FEE_NAME,
} from "./auctions/settlement/fees";
import { getAuthWithProfile } from "./lib/auth";
import { sellerPercentFee } from "./lib/buyerTotal";
import { publicCatalogueSaleTitle } from "./lib/catalogueSaleCopy";
import { toCents } from "./lib/money";
import { getSellerPayoutByLot } from "./lib/sellerPayouts";
import { readName } from "./lib/sellerSlugs";
import { sellerIdsOf } from "./myListings";

/** Seller fee rows read per lot, as many as the payout itself was built from. */
const FEE_ROWS_READ = 50;

const StatementLineValidator = v.object({
  name: v.string(),
  /** A fraction (0.08), for a percentage fee. */
  rate: v.optional(v.number()),
  amount: v.number(),
});

const StatementValidator = v.object({
  lotId: v.id("lots"),
  title: v.string(),
  lotNumber: v.optional(v.number()),
  saleTitle: v.optional(v.string()),
  /** The caller's own business or full name; never anyone else's. */
  sellerName: v.optional(v.string()),
  /** The sale's payment reference; the statement has no number of its own. */
  paymentReference: v.optional(v.string()),
  buyerPaymentConfirmedAt: v.number(),
  dueAt: v.number(),
  status: v.union(v.literal("pending"), v.literal("paid")),
  paidAt: v.optional(v.number()),
  transferReference: v.optional(v.string()),
  salePrice: v.number(),
  commission: v.number(),
  commissionRate: v.optional(v.number()),
  vatRatePct: v.number(),
  vat: v.number(),
  payout: v.number(),
  /** The seller fees that make up `commission`, to the cent. */
  lines: v.array(StatementLineValidator),
});

type StatementLine = Infer<typeof StatementLineValidator>;

/**
 * One fee line.
 *
 * @param name - The fee's name
 * @param amount - Rand
 * @param rate - Its fraction, for a percentage fee
 * @returns The line
 */
function line(name: string, amount: number, rate?: number): StatementLine {
  return { name, ...(rate !== undefined && { rate }), amount };
}

/**
 * The commission line for an amount the ledger does not itemise. It is named
 * as `admin/fees.ts` names it, and carries a rate only when that rate of the
 * sale price is exactly the amount.
 *
 * @param lot - The lot (its commission snapshot)
 * @param payout - The payout row
 * @param cents - The amount, in cents
 * @returns The line
 */
function derivedLine(
  lot: Doc<"lots">,
  payout: Doc<"sellerPayouts">,
  cents: number
): StatementLine {
  const snapshot = lot.resolvedSellerCommissionPct;
  const rate = snapshot ?? payout.commissionRate;
  const fits =
    rate !== undefined &&
    toCents(sellerPercentFee(payout.salePrice, rate, "fraction")) === cents;
  return line(
    snapshot === undefined ? PLATFORM_SELLER_FEE_NAME : AUCTION_SELLER_FEE_NAME,
    cents / 100,
    fits ? rate : undefined
  );
}

/**
 * The fee lines behind a payout's commission, always adding up to it.
 *
 * The ledger's seller rows written up to the payout are shown when they add up
 * to the stored amount; a row written later was not part of it. A commission
 * charged from the lot's own snapshot may have no row (lots settled before
 * snapshot commissions were written to the ledger): the difference is then
 * shown as a derived commission line. Rows that cannot be reconciled with the
 * stored amount are left out, and the stored amount is shown alone.
 *
 * @param ctx - Query context
 * @param lot - The lot
 * @param payout - The payout row
 * @returns The lines
 */
async function statementLines(
  ctx: QueryCtx,
  lot: Doc<"lots">,
  payout: Doc<"sellerPayouts">
): Promise<StatementLine[]> {
  const seller = await ctx.db
    .query("lotFees")
    .withIndex("by_lot_and_appliedTo", (q) =>
      q.eq("lotId", payout.lotId).eq("appliedTo", "seller")
    )
    .take(FEE_ROWS_READ);
  // The setting's row is inserted just before the payout, so it is included.
  const rows = seller.filter(
    (row) => row._creationTime <= payout._creationTime
  );
  const lines = rows.map((row) =>
    line(
      row.feeName,
      row.calculatedAmount,
      row.feeType === "percentage" ? row.rate : undefined
    )
  );
  const commissionCents = toCents(payout.commission);
  const missing =
    commissionCents -
    rows.reduce((sum, row) => sum + toCents(row.calculatedAmount), 0);
  if (missing === 0) return lines;
  if (missing > 0 && !rows.some((row) => row.feeType === "percentage")) {
    return [...lines, derivedLine(lot, payout, missing)];
  }
  return commissionCents === 0
    ? []
    : [derivedLine(lot, payout, commissionCents)];
}

/**
 * The name the signed-in seller's statement is made out to, from their own
 * profile only: the business name (`companyName`), else the registration
 * `fullName`, else `firstName` and `lastName`, else the account `name`. Unlike
 * the public seller name it is not shortened, and a stored name that cannot be
 * decrypted is skipped.
 *
 * @param ctx - Query context
 * @returns The name, or undefined when there is none
 */
async function ownSellerName(ctx: QueryCtx): Promise<string | undefined> {
  const profile = (await getAuthWithProfile(ctx))?.profile;
  if (!profile) return undefined;
  const company = profile.companyName?.trim();
  if (company) return company;

  const [full, first, last] = await Promise.all([
    readName(profile.fullName),
    readName(profile.firstName),
    readName(profile.lastName),
  ]);
  if (full.state === "ok") return full.text;
  if (first.state === "ok") {
    return last.state === "ok" ? `${first.text} ${last.text}` : first.text;
  }
  const name = profile.name?.trim();
  return name === "" ? undefined : name;
}

/**
 * Seller: the statement for the payout on one of the caller's sold lots. Null,
 * without saying why, when signed out, the lot is unknown, not the caller's or
 * not sold, or it has no payout record yet. Every amount and date of the payout
 * is the stored one; no current setting or rate is read.
 */
export const getMyPayoutStatement = query({
  args: { lotId: v.id("lots") },
  returns: v.union(StatementValidator, v.null()),
  handler: async (ctx, args) => {
    const ids = await sellerIdsOf(ctx);
    if (!ids) return null;
    const lot = await ctx.db.get("lots", args.lotId);
    if (lot?.status !== "sold" || !ids.includes(lot.sellerId)) return null;
    const row = await getSellerPayoutByLot(ctx, lot._id);
    // Also the payout's own seller: never show what is owed to someone else.
    if (!row || !ids.includes(row.sellerId)) return null;

    const [payment, auction, lines, sellerName] = await Promise.all([
      ctx.db.get("lotPayments", row.paymentId),
      lot.auctionId
        ? ctx.db.get("auctions", lot.auctionId)
        : Promise.resolve(null),
      statementLines(ctx, lot, row),
      ownSellerName(ctx),
    ]);

    return {
      lotId: lot._id,
      title: lot.title,
      ...(lot.lotNumber !== undefined && { lotNumber: lot.lotNumber }),
      ...(auction && { saleTitle: publicCatalogueSaleTitle(auction) }),
      ...(sellerName !== undefined && { sellerName }),
      ...(payment && { paymentReference: payment.reference }),
      buyerPaymentConfirmedAt: row.confirmedAt,
      dueAt: row.dueAt,
      status: row.status,
      ...(row.status === "paid" && {
        paidAt: row.paidAt,
        transferReference: row.paidReference,
      }),
      salePrice: row.salePrice,
      commission: row.commission,
      ...(row.commissionRate !== undefined && {
        commissionRate: row.commissionRate,
      }),
      vatRatePct: row.vatRatePct,
      vat: row.vat,
      payout: row.payout,
      lines,
    };
  },
});
