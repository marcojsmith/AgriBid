/**
 * Admin side of won-lot payments: the queue and the manual "payment received"
 * step. Queries return no decrypted PII; the buyer is shown by the plain
 * display name the admin deposits page already uses.
 */

import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";

import { mutation, query } from "../_generated/server";
import { logAudit } from "../admin_utils";
import {
  MAX_PAY_BY_EXTENSION_REASON_LENGTH,
  PAY_BY_EXTENSION_MAX_DAYS,
} from "../constants";
import { requireAdmin } from "../lib/auth";
import { issueInvoicesForPayment } from "../lib/invoiceTrigger";
import { DEPOSIT_CONFIRMER, notifyPaymentConfirmed } from "../lib/lotPayments";
import { notifyBestEffort } from "../lib/notify";
import { payByExtendedPushBody } from "../lib/notificationSpecs";
import { PAY_BY_REMINDER_WINDOW_MS } from "../lib/payByReminders";
import { DAY_MS, parseSastDateKey, sastDayIndex } from "../lib/sastDay";
import { createSellerPayout } from "../lib/sellerPayouts";

const statusValidator = v.union(
  v.literal("awaiting"),
  v.literal("paid_claimed"),
  v.literal("confirmed")
);

/** One payment in the admin queue. */
const PaymentRowValidator = v.object({
  paymentId: v.id("lotPayments"),
  lotId: v.id("lots"),
  lotTitle: v.string(),
  lotNumber: v.optional(v.number()),
  buyerId: v.string(),
  buyerName: v.optional(v.string()),
  reference: v.string(),
  status: statusValidator,
  total: v.number(),
  depositCredit: v.number(),
  amountDue: v.number(),
  payBy: v.number(),
  paidClaimedAt: v.optional(v.number()),
  confirmedAt: v.optional(v.number()),
  /** True when the buyer's registration deposit covered the payment in full. */
  confirmedByDeposit: v.boolean(),
  createdAt: v.number(),
  updatedAt: v.number(),
});

/**
 * Admin: lot payments, newest activity first, optionally one status.
 */
export const listLotPayments = query({
  args: {
    status: v.optional(statusValidator),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(PaymentRowValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
    pageStatus: v.optional(v.union(v.string(), v.null())),
    splitCursor: v.optional(v.union(v.string(), v.null())),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { status } = args;
    const result =
      status === undefined
        ? await ctx.db
            .query("lotPayments")
            .order("desc")
            .paginate(args.paginationOpts)
        : await ctx.db
            .query("lotPayments")
            .withIndex("by_status_and_updatedAt", (q) => q.eq("status", status))
            .order("desc")
            .paginate(args.paginationOpts);

    const page = await Promise.all(
      result.page.map(async (payment) => {
        const [lot, buyer] = await Promise.all([
          ctx.db.get("lots", payment.lotId),
          ctx.db
            .query("profiles")
            .withIndex("by_userId", (q) => q.eq("userId", payment.buyerId))
            .unique(),
        ]);
        return {
          paymentId: payment._id,
          lotId: payment.lotId,
          lotTitle: lot?.title ?? "Unknown lot",
          lotNumber: lot?.lotNumber,
          buyerId: payment.buyerId,
          buyerName: buyer?.name,
          reference: payment.reference,
          status: payment.status,
          total: payment.total,
          depositCredit: payment.depositCredit,
          amountDue: payment.amountDue,
          payBy: payment.payBy,
          paidClaimedAt: payment.paidClaimedAt,
          confirmedAt: payment.confirmedAt,
          confirmedByDeposit: payment.confirmedBy === DEPOSIT_CONFIRMER,
          createdAt: payment.createdAt,
          updatedAt: payment.updatedAt,
        };
      })
    );
    return { ...result, page };
  },
});

/**
 * Admin: the EFT arrived. Allowed from awaiting or paid_claimed; the buyer is
 * told their collection details are ready, and the seller's payout is created
 * with its due date.
 */
export const confirmLotPayment = mutation({
  args: { paymentId: v.id("lotPayments") },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const payment = await ctx.db.get("lotPayments", args.paymentId);
    if (!payment) throw new ConvexError("Payment not found.");
    if (payment.status === "confirmed") {
      throw new ConvexError("This payment is already confirmed.");
    }

    const now = Date.now();
    await ctx.db.patch("lotPayments", payment._id, {
      status: "confirmed",
      confirmedAt: now,
      confirmedBy: admin.userId ?? admin._id,
      updatedAt: now,
    });
    // The seller's payout falls due a set number of days from now (ADR 0021).
    await createSellerPayout(ctx, payment, now);
    // Never fails the confirmation: what cannot be issued waits (ADR 0068).
    await issueInvoicesForPayment(ctx, payment._id);
    await notifyPaymentConfirmed(ctx, payment);
    await logAudit(ctx, {
      action: "LOT_PAYMENT_CONFIRMED",
      targetId: payment.lotId,
      targetType: "lot",
      details: `${payment.reference}: ${String(payment.amountDue)} due, confirmed`,
    });
    return { success: true };
  },
});

/** A South African day as the audit log writes it: `30 Dec 2026`. */
const auditDay = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Johannesburg",
});

/**
 * Admin: give a buyer more time to pay. Only while the payment is awaiting,
 * and only to a later day; the new deadline is the end of that day in South
 * Africa. The buyer is told the new date. The reason goes to the audit log
 * only, never to the buyer. Nothing else about the payment changes.
 */
export const extendLotPayBy = mutation({
  args: {
    paymentId: v.id("lotPayments"),
    /** The new pay-by day in South Africa, `YYYY-MM-DD`. */
    date: v.string(),
    reason: v.string(),
  },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const payment = await ctx.db.get("lotPayments", args.paymentId);
    if (!payment) throw new ConvexError("Payment not found.");
    if (payment.status === "paid_claimed") {
      throw new ConvexError(
        "The buyer says they've paid. Check the payment instead."
      );
    }
    if (payment.status === "confirmed") {
      throw new ConvexError("This payment is already confirmed.");
    }

    const reason = args.reason.trim();
    if (reason === "") throw new ConvexError("Give a reason.");
    if (reason.length > MAX_PAY_BY_EXTENSION_REASON_LENGTH) {
      throw new ConvexError(
        `The reason can be at most ${String(MAX_PAY_BY_EXTENSION_REASON_LENGTH)} characters.`
      );
    }

    const start = parseSastDateKey(args.date);
    if (start === null) throw new ConvexError("Choose a valid date.");
    const now = Date.now();
    const day = sastDayIndex(start);
    if (day < sastDayIndex(now)) {
      throw new ConvexError("The new date can't be in the past.");
    }
    // A later day than the one now stored, so a stale dialog can never
    // shorten a date another admin has already moved.
    if (day <= sastDayIndex(payment.payBy)) {
      throw new ConvexError("Choose a day after the current pay-by date.");
    }
    if (day - sastDayIndex(now) > PAY_BY_EXTENSION_MAX_DAYS) {
      throw new ConvexError(
        `Choose a date at most ${String(PAY_BY_EXTENSION_MAX_DAYS)} days from today.`
      );
    }

    const payBy = start + DAY_MS - 1;
    await ctx.db.patch("lotPayments", payment._id, {
      payBy,
      // Cleared so the reminder goes out again for the new date. A date that
      // is already inside the reminder window counts as reminded: the notice
      // below says the same thing.
      reminderSentAt:
        payBy - now <= PAY_BY_REMINDER_WINDOW_MS ? now : undefined,
      updatedAt: now,
    });
    await logAudit(ctx, {
      action: "LOT_PAY_BY_EXTENDED",
      targetId: payment.lotId,
      targetType: "lot",
      details: `${payment.reference}: pay-by date ${auditDay.format(payment.payBy)} changed to ${auditDay.format(payBy)}. Reason: ${reason}`,
    });
    const lot = await ctx.db.get("lots", payment.lotId);
    const snapshot = {
      lotTitle: lot?.title,
      lotNumber: lot?.lotNumber,
      amount: payment.amountDue,
      payBy,
    };
    await notifyBestEffort(ctx, {
      recipientId: payment.buyerId,
      kind: "payByExtended",
      target: { type: "payment", paymentId: payment._id, lotId: payment.lotId },
      snapshot,
      eventKey: `payment:${payment._id}`,
      // A second extension is news again, so the row is marked unread.
      onExisting: "refresh",
      pushTag: `payby-${payment.lotId}`,
      pushBody: payByExtendedPushBody(snapshot),
    });
    return { success: true };
  },
});
