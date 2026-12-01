/**
 * Admin side of seller payouts (ADR 0021). The payouts page that calls it is a
 * later PR; for now this is the one write: "Mark paid" with the transfer date
 * and reference.
 */

import { ConvexError, v } from "convex/values";

import { mutation } from "../_generated/server";
import { logAudit } from "../admin_utils";
import { requireAdmin } from "../lib/auth";
import { formatNotificationRand, notifyUser } from "../lib/notify";
import { getLotPaymentByLot } from "../lib/lotPayments";
import { createSellerPayout, getSellerPayoutByLot } from "../lib/sellerPayouts";

/** Longest transfer reference accepted. */
export const MAX_PAYOUT_REFERENCE_LENGTH = 60;
/** A paid date may be at most this far in the future (clock skew). */
const FUTURE_SLACK_MS = 60 * 60 * 1000;
/** Clock skew allowed before the confirmation time. */
const CONFIRMED_SLACK_MS = 5 * 60 * 1000;

/**
 * Admin: the seller has been paid. Needs the payout (it exists once the
 * buyer's payment is confirmed; for a sale confirmed before payouts were
 * recorded it is created here from that confirmation, in the same
 * transaction), the transfer date (not in the future, not
 * before confirmation, allowing five minutes of clock skew) and the bank reference. Refused when it
 * is already paid. Audited, and the seller gets an in-app notice.
 */
export const markPayoutPaid = mutation({
  args: {
    lotId: v.id("lots"),
    paidAt: v.number(),
    reference: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    let payout = await getSellerPayoutByLot(ctx, args.lotId);
    let created = false;
    if (!payout) {
      const payment = await getLotPaymentByLot(ctx, args.lotId);
      if (
        payment?.status === "confirmed" &&
        payment.confirmedAt !== undefined
      ) {
        payout = await createSellerPayout(ctx, payment, payment.confirmedAt);
        created = payout !== null;
      }
    }
    if (!payout) {
      throw new ConvexError(
        "There is no payout for this lot yet. Confirm the buyer's payment first."
      );
    }
    if (payout.status === "paid") {
      throw new ConvexError("This payout is already marked paid.");
    }
    const reference = args.reference.trim();
    if (reference === "" || reference.length > MAX_PAYOUT_REFERENCE_LENGTH) {
      throw new ConvexError(
        `Enter the transfer reference (up to ${String(MAX_PAYOUT_REFERENCE_LENGTH)} characters).`
      );
    }
    const now = Date.now();
    if (
      !Number.isFinite(args.paidAt) ||
      args.paidAt > now + FUTURE_SLACK_MS ||
      args.paidAt < payout.confirmedAt - CONFIRMED_SLACK_MS
    ) {
      throw new ConvexError(
        "The paid date can't be in the future or before the buyer paid."
      );
    }

    const adminId = admin.userId ?? admin._id;
    await ctx.db.patch("sellerPayouts", payout._id, {
      status: "paid",
      paidAt: args.paidAt,
      paidReference: reference,
      paidBy: adminId,
      updatedAt: now,
    });
    const lot = await ctx.db.get("lots", payout.lotId);
    await notifyUser(ctx, {
      recipientId: payout.sellerId,
      type: "success",
      title: "Payout paid",
      message: `We paid you ${formatNotificationRand(payout.payout)} for ${lot?.title ?? "your lot"}. Reference ${reference}.`,
      link: `/dashboard/listings/${payout.lotId}/sale`,
    });
    await logAudit(ctx, {
      action: "SELLER_PAYOUT_PAID",
      targetId: payout.lotId,
      targetType: "lot",
      details: `${String(payout.payout)} paid, reference ${reference}${created ? " (payout record created from the confirmation)" : ""}`,
    });
    return null;
  },
});
