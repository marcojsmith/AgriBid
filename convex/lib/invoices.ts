/**
 * Issuing tax invoices (ADR 0068). Amounts come from the stored payment and
 * payout, never the fee ledger. A written document is never changed.
 *
 * Everything here runs inside one mutation, so a failure after a number is
 * taken rolls the number back: the series has no gaps.
 */

import { logAudit } from "../admin_utils";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { getVatRateHandler } from "../admin/settings";
import { publicCatalogueSaleTitle } from "./catalogueSaleCopy";
import { encryptPII } from "./encryption";
import { readRecipient, readSupplier } from "./invoiceParties";
import type {
  InvoiceHoldReason,
  InvoiceRole,
  InvoiceSeries,
} from "./invoiceValidators";
import { rateUnits, toCents } from "./money";
import { getSellerPayoutByLot } from "./sellerPayouts";
import { MOCK_SELLER_EMAIL } from "../seeding/mockData";
import { isDemoBidder } from "./wbtImport";

/** Days after payment confirmation by which an invoice is due. */
export const INVOICE_DUE_DAYS = 21;

const DAY_MS = 24 * 60 * 60 * 1000;

/** How a stored VAT amount may differ from the current rate's, in rand. */
const VAT_TOLERANCE_RAND = 1;

/** Prefix of a series no admin has edited. */
export const DEFAULT_PREFIX: Record<InvoiceSeries, string> = {
  invoice: "INV-",
  credit_note: "CN-",
};

/** Digits a number is padded to. */
const NUMBER_DIGITS = 6;

/** What processing one role of a payment did. */
export type InvoiceOutcome = "issued" | "exists" | "held" | "none";

/**
 * Whether a payment's ids mark it as demo data: a `mock-` buyer or seller.
 * Reads nothing; {@link isDemoSale} is the full check.
 *
 * @param payment - The payment
 * @returns True for demo
 */
export function isDemoPayment(
  payment: Pick<Doc<"lotPayments">, "buyerId" | "sellerId">
): boolean {
  return isDemoBidder(payment.buyerId) || isDemoBidder(payment.sellerId);
}

/**
 * Whether a payment is demo data: a `mock-` id, or the mock seller's account,
 * which has an ordinary id once it signs in through Clerk.
 *
 * @param ctx - Query or mutation context
 * @param payment - The payment
 * @returns True for demo
 */
export async function isDemoSale(
  ctx: QueryCtx,
  payment: Pick<Doc<"lotPayments">, "buyerId" | "sellerId">
): Promise<boolean> {
  if (isDemoPayment(payment)) return true;
  const seller = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", payment.sellerId))
    .unique();
  return seller?.email === MOCK_SELLER_EMAIL;
}

/** The money of one document. */
export interface InvoiceFee {
  amountExVat: number;
  vat: number;
  total: number;
  /** Undefined when an older payment's rate cannot be established. */
  vatRatePct: number | undefined;
  description: string;
  netPayout?: number;
}

/**
 * A rate as a percentage for print: 0.12 is "12".
 *
 * @param fraction - The stored rate
 * @returns The percentage text
 */
function percentText(fraction: number): string {
  return String(rateUnits(fraction, "fraction") / 10_000);
}

/**
 * The fee one party is invoiced for, from the stored payment or payout.
 *
 * @param ctx - Query or mutation context
 * @param payment - The confirmed payment
 * @param role - Buyer or seller
 * @returns The fee; "none" for a zero fee; "no_payout" when the seller's
 *   payout record is missing, so the commission is unknown
 */
export async function feeFor(
  ctx: QueryCtx,
  payment: Doc<"lotPayments">,
  role: InvoiceRole
): Promise<InvoiceFee | "none" | "no_payout"> {
  if (role === "buyer") {
    const { premium, vat, premiumRate } = payment;
    if (premium <= 0) return "none";
    let vatRatePct = payment.vatRatePct;
    if (vatRatePct === undefined) {
      const current = (await getVatRateHandler(ctx)).vatRatePct;
      const expected = Math.round((premium * current) / 100);
      if (Math.abs(expected - vat) <= VAT_TOLERANCE_RAND) vatRatePct = current;
    }
    const what =
      premiumRate === undefined
        ? "Buyer's premium and fees"
        : `Buyer's premium (${percentText(premiumRate)}%)`;
    return {
      amountExVat: premium,
      vat,
      total: (toCents(premium) + toCents(vat)) / 100,
      vatRatePct,
      description: `${what} on the purchase of a lot at auction`,
    };
  }
  const payout = await getSellerPayoutByLot(ctx, payment.lotId);
  if (!payout) return "no_payout";
  if (payout.commission <= 0) return "none";
  const what =
    payout.commissionRate === undefined
      ? "Seller commission and fees"
      : `Seller commission (${percentText(payout.commissionRate)}%)`;
  return {
    amountExVat: payout.commission,
    vat: payout.vat,
    total: (toCents(payout.commission) + toCents(payout.vat)) / 100,
    vatRatePct: payout.vatRatePct,
    description: `${what} on the sale of a lot at auction`,
    netPayout: payout.payout,
  };
}

/**
 * The sequence row of a series, if one exists yet.
 *
 * @param ctx - Query or mutation context
 * @param series - The series
 * @returns The row, or null
 */
export async function getSequence(
  ctx: QueryCtx,
  series: InvoiceSeries
): Promise<Doc<"invoiceSequences"> | null> {
  return await ctx.db
    .query("invoiceSequences")
    .withIndex("by_series", (q) => q.eq("series", series))
    .unique();
}

/**
 * Takes the next number of a series and locks its settings. Must be called in
 * the mutation that writes the document.
 *
 * @param ctx - Mutation context
 * @param series - The series
 * @param at - Issue time
 * @returns The formatted number
 */
export async function takeNumber(
  ctx: MutationCtx,
  series: InvoiceSeries,
  at: number
): Promise<string> {
  const row = await getSequence(ctx, series);
  const prefix = row?.prefix ?? DEFAULT_PREFIX[series];
  const next = row?.next ?? 1;
  if (row) {
    await ctx.db.patch("invoiceSequences", row._id, {
      next: next + 1,
      firstIssuedAt: row.firstIssuedAt ?? at,
    });
  } else {
    await ctx.db.insert("invoiceSequences", {
      series,
      prefix,
      next: next + 1,
      firstIssuedAt: at,
    });
  }
  return `${prefix}${String(next).padStart(NUMBER_DIGITS, "0")}`;
}

/**
 * Writes a new numbered document and its audit entry.
 *
 * @param ctx - Mutation context
 * @param document - Everything but the number and issue time
 * @param audit - The audit action
 * @returns The new document's id and number
 */
export async function writeDocument(
  ctx: MutationCtx,
  document: Omit<
    Doc<"invoiceDocuments">,
    "_id" | "_creationTime" | "number" | "issuedAt"
  >,
  audit: "INVOICE_ISSUED" | "CREDIT_NOTE_ISSUED" | "INVOICE_CORRECTED"
): Promise<{ documentId: Id<"invoiceDocuments">; number: string }> {
  const issuedAt = Date.now();
  const number = await takeNumber(ctx, document.series, issuedAt);
  const documentId = await ctx.db.insert("invoiceDocuments", {
    ...document,
    number,
    issuedAt,
  });
  // No names or addresses: only the numbers that identify it.
  await logAudit(ctx, {
    action: audit,
    targetId: documentId,
    targetType: "invoice",
    details: `${number} for payment ${document.paymentReference}`,
    system: true,
  });
  return { documentId, number };
}

/**
 * The waiting row of one role of a payment.
 *
 * @param ctx - Query or mutation context
 * @param paymentId - The payment
 * @param role - Buyer or seller
 * @returns The row, or null
 */
async function getWaiting(
  ctx: QueryCtx,
  paymentId: Id<"lotPayments">,
  role: InvoiceRole
): Promise<Doc<"invoiceWaiting"> | null> {
  return await ctx.db
    .query("invoiceWaiting")
    .withIndex("by_paymentId_and_role", (q) =>
      q.eq("paymentId", paymentId).eq("role", role)
    )
    .unique();
}

/**
 * Removes a role's waiting row, if any.
 *
 * @param ctx - Mutation context
 * @param paymentId - The payment
 * @param role - Buyer or seller
 */
async function stopWaiting(
  ctx: MutationCtx,
  paymentId: Id<"lotPayments">,
  role: InvoiceRole
): Promise<void> {
  const row = await getWaiting(ctx, paymentId, role);
  if (row) await ctx.db.delete("invoiceWaiting", row._id);
}

/**
 * Puts an invoice on the waiting list, or updates why it is there.
 *
 * @param ctx - Mutation context
 * @param payment - The confirmed payment
 * @param role - Buyer or seller
 * @param reason - Why it cannot be issued
 */
export async function holdInvoice(
  ctx: MutationCtx,
  payment: Doc<"lotPayments">,
  role: InvoiceRole,
  reason: InvoiceHoldReason
): Promise<void> {
  const row = await getWaiting(ctx, payment._id, role);
  if (row) {
    if (row.reason !== reason) {
      await ctx.db.patch("invoiceWaiting", row._id, { reason });
    }
    return;
  }
  await queueInvoice(ctx, payment, role, reason);
}

/**
 * Adds a waiting row without looking for one first: only for a payment with
 * none, or from {@link holdInvoice}.
 *
 * @param ctx - Mutation context
 * @param payment - The confirmed payment
 * @param role - Buyer or seller
 * @param reason - Why it is waiting
 */
export async function queueInvoice(
  ctx: MutationCtx,
  payment: Pick<
    Doc<"lotPayments">,
    "_id" | "lotId" | "buyerId" | "sellerId" | "confirmedAt"
  >,
  role: InvoiceRole,
  reason: InvoiceHoldReason
): Promise<void> {
  const confirmedAt = payment.confirmedAt ?? Date.now();
  await ctx.db.insert("invoiceWaiting", {
    paymentId: payment._id,
    lotId: payment.lotId,
    role,
    recipientId: role === "buyer" ? payment.buyerId : payment.sellerId,
    reason,
    confirmedAt,
    dueAt: confirmedAt + INVOICE_DUE_DAYS * DAY_MS,
  });
}

/**
 * Issues one party's invoice for a confirmed payment, or puts it on the
 * waiting list. Idempotent. Only call it for a confirmation made now or for a
 * row already waiting: older payments are never invoiced.
 *
 * @param ctx - Mutation context
 * @param paymentId - The payment
 * @param role - Buyer or seller
 * @returns What happened
 */
export async function processInvoiceFor(
  ctx: MutationCtx,
  paymentId: Id<"lotPayments">,
  role: InvoiceRole
): Promise<InvoiceOutcome> {
  const payment = await ctx.db.get("lotPayments", paymentId);
  const existing = await ctx.db
    .query("invoiceDocuments")
    .withIndex("by_paymentId_and_role_and_series", (q) =>
      q.eq("paymentId", paymentId).eq("role", role).eq("series", "invoice")
    )
    .first();
  if (existing) {
    await stopWaiting(ctx, paymentId, role);
    return "exists";
  }
  if (!payment) {
    // Cleared by a dev reset: there is nothing left to invoice.
    await stopWaiting(ctx, paymentId, role);
    return "none";
  }
  if (payment.status !== "confirmed") return "none";
  // A demo sale may have been queued before it was known to be one.
  const fee = (await isDemoSale(ctx, payment))
    ? "none"
    : await feeFor(ctx, payment, role);
  if (fee === "none") {
    await stopWaiting(ctx, paymentId, role);
    return "none";
  }

  const hold = async (reason: InvoiceHoldReason) => {
    await holdInvoice(ctx, payment, role, reason);
    return "held" as const;
  };
  if (fee === "no_payout") return await hold("error");
  const { supplier } = await readSupplier(ctx);
  if (!supplier) return await hold("invoicing_off");
  const { vatRatePct } = fee;
  if (vatRatePct === undefined) return await hold("vat_rate_unknown");
  const recipientId = role === "buyer" ? payment.buyerId : payment.sellerId;
  const party = await readRecipient(ctx, recipientId);
  if ("reason" in party) return await hold(party.reason);

  const lot = await ctx.db.get("lots", payment.lotId);
  const sale = lot?.auctionId
    ? await ctx.db.get("auctions", lot.auctionId)
    : null;
  const recipient = await encryptPII(JSON.stringify(party.recipient));
  if (recipient === undefined) return await hold("error");
  await writeDocument(
    ctx,
    {
      series: "invoice",
      role,
      recipientId,
      paymentId,
      lotId: payment.lotId,
      supplier,
      recipient,
      lot: {
        title: lot?.title ?? "Lot",
        ...(lot?.lotNumber !== undefined && { lotNumber: lot.lotNumber }),
        ...(sale && { saleTitle: publicCatalogueSaleTitle(sale) }),
      },
      description: fee.description,
      amountExVat: fee.amountExVat,
      vatRatePct,
      vat: fee.vat,
      total: fee.total,
      paymentReference: payment.reference,
      paidAt: payment.confirmedAt ?? Date.now(),
      hammerPrice: payment.bid,
      ...(fee.netPayout !== undefined && { netPayout: fee.netPayout }),
    },
    "INVOICE_ISSUED"
  );
  await stopWaiting(ctx, paymentId, role);
  return "issued";
}
