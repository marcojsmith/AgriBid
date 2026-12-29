/**
 * The best-effort way into invoicing: an invoice problem must never fail a
 * payment confirmation or a payout (ADR 0068).
 *
 * Each invoice runs in its own nested mutation, so a throw rolls back only
 * that invoice (and the number it took), as settlement does per lot (ADR 0033).
 */

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  holdInvoice,
  isDemoPayment,
  isDemoSale,
  queueInvoice,
  type InvoiceOutcome,
} from "./invoices";
import type { InvoiceRole } from "./invoiceValidators";

/**
 * Issues or queues one invoice, swallowing any failure into a waiting row.
 *
 * @param ctx - Mutation context
 * @param paymentId - The payment
 * @param role - Buyer or seller
 * @returns What happened
 */
export async function issueInvoiceSafely(
  ctx: MutationCtx,
  paymentId: Id<"lotPayments">,
  role: InvoiceRole
): Promise<InvoiceOutcome> {
  try {
    const outcome: InvoiceOutcome = await ctx.runMutation(
      internal.invoices.processInvoice,
      { paymentId, role }
    );
    return outcome;
  } catch (error) {
    console.error(`Invoice for payment ${paymentId} (${role}) failed`, error);
    try {
      const payment = await ctx.db.get("lotPayments", paymentId);
      if (payment && !(await isDemoSale(ctx, payment))) {
        await holdInvoice(ctx, payment, role, "error");
      }
    } catch (queueError) {
      console.error("Could not queue the invoice", queueError);
    }
    return "held";
  }
}

/**
 * Issues or queues both invoices of a payment just confirmed.
 *
 * @param ctx - Mutation context
 * @param paymentId - The payment
 */
export async function issueInvoicesForPayment(
  ctx: MutationCtx,
  paymentId: Id<"lotPayments">
): Promise<void> {
  // In order: the buyer's number comes first.
  await issueInvoiceSafely(ctx, paymentId, "buyer");
  await issueInvoiceSafely(ctx, paymentId, "seller");
}

/**
 * For a confirmation inside a sale mutation, which has no reads to spare: puts
 * both invoices on the waiting list and schedules the issuing, which removes
 * them. A job that never runs therefore loses nothing.
 *
 * @param ctx - Mutation context
 * @param payment - The payment just confirmed
 * @param payout - Its payout, when one was written
 */
export async function deferInvoicesForPayment(
  ctx: MutationCtx,
  payment: Doc<"lotPayments">,
  payout: Doc<"sellerPayouts"> | null
): Promise<void> {
  if (isDemoPayment(payment)) return;
  if (payment.premium > 0) {
    await queueInvoice(ctx, payment, "buyer", "error");
  }
  if (!payout || payout.commission > 0) {
    await queueInvoice(ctx, payment, "seller", "error");
  }
  await ctx.scheduler.runAfter(0, internal.invoices.issueForPayment, {
    paymentId: payment._id,
  });
}
