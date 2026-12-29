/**
 * Won-lot payment records: one `lotPayments` row per lot that sells with a
 * winner. Created in the same mutation that marks the lot sold, so a sold lot
 * always has exactly one record (lots sold before this shipped have none).
 */

import { ConvexError } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  getBuyerPremiumPct,
  readProclaimedHolidays,
} from "../admin/platformSettings";
import { getVatRateHandler } from "../admin/settings";
import { activeBuyerFees } from "../auctions/helpers";
import { COLLECT_WITHIN_DAYS, PAY_BY_BUSINESS_DAYS } from "../constants";
import { addBusinessDays } from "./businessDays";
import { calculateBuyerTotal, premiumFromRate } from "./buyerTotal";
import { percentToFraction, resolveBuyerPremium } from "./buyerPremium";
import { issueInvoicesForPayment } from "./invoiceTrigger";
import { notifyBestEffort } from "./notify";
import { createSellerPayout } from "./sellerPayouts";
import { generateReference } from "./registration";
import { isDemoBidder } from "./wbtImport";
import { emitWebhook } from "./webhookEvents";

/** How many times a unique payment reference is retried before giving up. */
const REFERENCE_ATTEMPTS = 5;

export { formatPayBy } from "./notificationSpecs";

/** Milliseconds in a day. */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The collect-by deadline of a confirmed payment.
 *
 * @param confirmedAt - When the payment was confirmed
 * @returns Epoch milliseconds
 */
export function collectByFrom(confirmedAt: number): number {
  return confirmedAt + COLLECT_WITHIN_DAYS * DAY_MS;
}

/**
 * Whether a payment or deposit reference is already used by either table, so
 * the two kinds of reference can never collide.
 *
 * @param ctx - Query or mutation context
 * @param reference - The candidate
 * @returns True when taken
 */
export async function isReferenceTaken(
  ctx: QueryCtx,
  reference: string
): Promise<boolean> {
  const [deposit, payment] = await Promise.all([
    ctx.db
      .query("registrationDeposits")
      .withIndex("by_reference", (q) => q.eq("reference", reference))
      .first(),
    ctx.db
      .query("lotPayments")
      .withIndex("by_reference", (q) => q.eq("reference", reference))
      .first(),
  ]);
  return deposit !== null || payment !== null;
}

/**
 * Generates a payment reference unique across deposits and lot payments.
 *
 * @param ctx - Query or mutation context
 * @param rand - Random source (injectable for tests)
 * @returns The reference
 * @throws ConvexError after five collisions
 */
export async function generateUniqueReference(
  ctx: QueryCtx,
  rand?: () => number
): Promise<string> {
  for (let attempt = 0; attempt < REFERENCE_ATTEMPTS; attempt++) {
    const reference = generateReference(rand);
    if (!(await isReferenceTaken(ctx, reference))) return reference;
  }
  throw new ConvexError("Couldn't create a payment reference. Try again.");
}

/**
 * The buyer's premium and fixed buyer fees for a lot, resolved the way the lot
 * page (`toLotDetail`) resolves them, so the payment equals what was promised.
 *
 * @param ctx - Query or mutation context
 * @param lot - The lot
 * @returns Premium fraction and fixed fees in rand
 */
export async function resolveLotBuyerFees(
  ctx: QueryCtx,
  lot: Doc<"lots">
): Promise<{ fraction: number; fixedFees: number }> {
  const premium = await resolveBuyerPremium(ctx, lot);
  const fees = await activeBuyerFees(ctx);
  const fraction =
    premium.rate ??
    fees.rowsFraction ??
    percentToFraction(await getBuyerPremiumPct(ctx));
  return { fraction, fixedFees: fees.fixedFees };
}

/**
 * Creates the payment record for a lot that was just sold to `winnerId`.
 * Idempotent: an existing record for the lot is returned untouched.
 *
 * The pay-by date skips weekends, public holidays and the admin's proclaimed
 * dates (ADR 0020).
 *
 * Amounts use the lot-page maths (`calculateBuyerTotal`, whole rand). The
 * winner's received registration deposit is credited once, against their first
 * won lot. Notifies the winner.
 *
 * @param ctx - Mutation context
 * @param lot - The lot (any snapshot; only fee fields are read)
 * @param winnerId - The winning buyer
 * @param bid - The hammer price
 * @param at - The sale time (settlement or accept time)
 * @returns The payment record, or null for a showcase demo bidder (the
 *   imported demo sales never produce real payments)
 */
export async function createLotPayment(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  winnerId: string,
  bid: number,
  at: number
): Promise<Doc<"lotPayments"> | null> {
  if (isDemoBidder(winnerId)) return null;
  const existing = await ctx.db
    .query("lotPayments")
    .withIndex("by_lotId", (q) => q.eq("lotId", lot._id))
    .first();
  if (existing) return existing;

  const [vatRate, buyerFees, reference, proclaimed] = await Promise.all([
    getVatRateHandler(ctx),
    resolveLotBuyerFees(ctx, lot),
    generateUniqueReference(ctx),
    readProclaimedHolidays(ctx),
  ]);
  // VAT on the premium only, never on the bid (ADR 0017).
  const { premium, vat, total } = calculateBuyerTotal({
    bid,
    premium: premiumFromRate(bid, buyerFees.fraction) + buyerFees.fixedFees,
    vatRatePct: vatRate.vatRatePct,
  });

  // Fixed at the sale: a later change to the holiday list does not move it.
  const payBy = addBusinessDays(at, PAY_BY_BUSINESS_DAYS, proclaimed);

  const paymentId = await ctx.db.insert("lotPayments", {
    lotId: lot._id,
    buyerId: winnerId,
    sellerId: lot.sellerId,
    reference,
    bid: Math.round(bid),
    premium,
    vat,
    total,
    depositCredit: 0,
    amountDue: total,
    vatRatePct: vatRate.vatRatePct,
    ...(buyerFees.fixedFees === 0 && { premiumRate: buyerFees.fraction }),
    status: "awaiting",
    payBy,
    createdAt: at,
    updatedAt: at,
  });
  // Credits the buyer's earliest awaiting payment (this one, unless an older
  // one is still waiting) when their deposit is received and not yet used.
  // Invoices wait for the commit: settlement has no reads to spare for them.
  const credited = await applyDepositCredit(ctx, winnerId, at, {
    deferInvoices: true,
  });
  // Read again only when the credit went elsewhere: settlement is near its
  // read limit.
  const current =
    (credited?._id === paymentId ? credited : null) ??
    (await ctx.db.get("lotPayments", paymentId));

  if (current?.status !== "confirmed") {
    await notifyBestEffort(ctx, {
      recipientId: winnerId,
      kind: "lotWon",
      target: { type: "payment", paymentId, lotId: lot._id },
      snapshot: {
        lotTitle: lot.title,
        lotNumber: lot.lotNumber,
        amount: current?.amountDue ?? total,
        payBy,
      },
      eventKey: `payment:${String(paymentId)}`,
      onExisting: "refreshIfChanged",
      pushTag: `won-${lot._id}`,
    });
  }

  if (!current) throw new ConvexError("Couldn't create the payment record.");
  return current;
}

/**
 * Credits a buyer's received registration deposit, once, against their earliest
 * awaiting payment ("credited once, against the first won lot"). The credit is
 * `min(deposit, total)`; what is left over can still be refunded.
 *
 * Called when a payment is created and when an admin marks the deposit
 * received, so it works whichever happens first. Does nothing unless the
 * deposit is `received` and not yet credited, and the buyer has an awaiting
 * payment.
 *
 * @param ctx - Mutation context
 * @param buyerId - The buyer
 * @param at - Timestamp for the updates
 * @param options - Options
 * @param options.deferInvoices - Issue the invoices in a function scheduled by
 *   this mutation instead of inside it (the sale path, ADR 0068)
 * @returns The payment that received the credit, or null
 */
export async function applyDepositCredit(
  ctx: MutationCtx,
  buyerId: string,
  at: number,
  options: { deferInvoices?: boolean } = {}
): Promise<Doc<"lotPayments"> | null> {
  const deposit = await ctx.db
    .query("registrationDeposits")
    .withIndex("by_userId", (q) => q.eq("userId", buyerId))
    .unique();
  if (deposit?.status !== "received" || deposit.creditedLotId !== undefined) {
    return null;
  }
  const awaiting = await ctx.db
    .query("lotPayments")
    .withIndex("by_buyerId_and_status", (q) =>
      q.eq("buyerId", buyerId).eq("status", "awaiting")
    )
    .take(100);
  const target = awaiting.reduce<Doc<"lotPayments"> | null>(
    (best, row) =>
      best === null || row.createdAt < best.createdAt ? row : best,
    null
  );
  if (!target) return null;

  const credit = Math.max(
    0,
    Math.min(deposit.receivedAmount ?? deposit.amount, target.total)
  );
  await ctx.db.patch("lotPayments", target._id, {
    depositCredit: credit,
    amountDue: target.total - credit,
    updatedAt: at,
  });
  await ctx.db.patch("registrationDeposits", deposit._id, {
    creditedLotId: target.lotId,
    creditedAt: at,
    creditedAmount: credit,
    updatedAt: at,
  });
  const credited = {
    ...target,
    depositCredit: credit,
    amountDue: target.total - credit,
  };
  // Nothing left to pay: no admin has anything to check, so confirm it now.
  if (credited.amountDue <= 0) {
    await ctx.db.patch("lotPayments", target._id, {
      status: "confirmed",
      confirmedAt: at,
      confirmedBy: DEPOSIT_CONFIRMER,
    });
    await createSellerPayout(ctx, target, at);
    if (options.deferInvoices) {
      await ctx.scheduler.runAfter(0, internal.invoices.issueForPayment, {
        paymentId: target._id,
      });
    } else {
      await issueInvoicesForPayment(ctx, target._id);
    }
    await notifyPaymentConfirmed(ctx, target);
    return {
      ...credited,
      status: "confirmed",
      confirmedAt: at,
      confirmedBy: DEPOSIT_CONFIRMER,
    };
  }
  return credited;
}

/** `confirmedBy` of a payment the registration deposit covered in full. */
export const DEPOSIT_CONFIRMER = "deposit";

/**
 * Tells the buyer their payment is confirmed (in-app, plus push unless they
 * switched "Lots you win" off), and the seller that the buyer has paid. Used by
 * the admin confirmation and by a payment the deposit covered in full.
 *
 * @param ctx - Mutation context
 * @param payment - The payment (its id, lot, buyer and seller are read)
 */
export async function notifyPaymentConfirmed(
  ctx: MutationCtx,
  payment: Pick<Doc<"lotPayments">, "_id" | "lotId" | "buyerId" | "sellerId">
): Promise<void> {
  const lot = await ctx.db.get("lots", payment.lotId);
  const target = {
    type: "payment" as const,
    paymentId: payment._id,
    lotId: payment.lotId,
  };
  const snapshot = { lotTitle: lot?.title, lotNumber: lot?.lotNumber };
  await notifyBestEffort(ctx, {
    recipientId: payment.buyerId,
    kind: "lotPaymentConfirmed",
    target,
    snapshot,
    eventKey: `payment:${payment._id}`,
    onExisting: "refreshIfChanged",
  });
  await notifyBestEffort(ctx, {
    recipientId: payment.sellerId,
    kind: "buyerPaid",
    target,
    snapshot,
    eventKey: `buyer-paid:${payment._id}`,
  });
  await emitWebhook(ctx, {
    type: "payment.confirmed",
    lotId: payment.lotId,
    occurredAt: Date.now(),
  });
}

/**
 * Clears the credited-lot fields on every deposit. For the dev seed clears that
 * delete all `lotPayments` rows, so no deposit is left pointing at a payment
 * that no longer exists.
 *
 * @param ctx - Mutation context
 */
export async function releaseAllDepositCredits(
  ctx: MutationCtx
): Promise<void> {
  // Dev-only clears: a bounded read is plenty (one deposit per user).
  const deposits = await ctx.db.query("registrationDeposits").take(5000);
  for (const deposit of deposits) {
    if (deposit.creditedLotId === undefined) continue;
    await ctx.db.patch("registrationDeposits", deposit._id, {
      creditedLotId: undefined,
      creditedAt: undefined,
      creditedAmount: undefined,
    });
  }
}

/**
 * Looks up a lot's payment record.
 *
 * @param ctx - Query or mutation context
 * @param lotId - The lot
 * @returns The record, or null
 */
export async function getLotPaymentByLot(
  ctx: QueryCtx,
  lotId: Id<"lots">
): Promise<Doc<"lotPayments"> | null> {
  return await ctx.db
    .query("lotPayments")
    .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
    .first();
}
