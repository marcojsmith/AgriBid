/**
 * Admin side of seller payouts (ADR 0021): Finance → Payouts. The due list
 * (oldest due first), the paid history (newest transfer first, ADR 0023), the
 * tab counts and the one write, "Mark paid" with the transfer date and
 * reference. Every amount is the snapshot on the `sellerPayouts` row, never
 * recomputed from today's settings, so it equals the seller's Sale details.
 * Nothing here returns bank details, ID numbers or addresses.
 */

import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";

import type { Doc } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { countUpTo, logAudit } from "../admin_utils";
import { resolveImageUrls } from "../auctions/helpers";
import { MAX_PAYOUT_REFERENCE_LENGTH } from "../constants";
import { requireAdmin } from "../lib/auth";
import { formatNotificationRand, notifyUser } from "../lib/notify";
import { getLotPaymentByLot } from "../lib/lotPayments";
import { createSellerPayout, getSellerPayoutByLot } from "../lib/sellerPayouts";
import { resolveDisplayNames } from "../lib/userNames";
import { firstPhoto } from "../myListings";
import { getSellerPayoutDays } from "./platformSettings";

/** A paid date may be at most this far in the future (clock skew). */
const FUTURE_SLACK_MS = 60 * 60 * 1000;
/** Clock skew allowed before the confirmation time. */
const CONFIRMED_SLACK_MS = 5 * 60 * 1000;
/** The most rows one page returns ("Show more" asks for the next). */
const PAGE_LIMIT = 50;
/** Tab counts stop here ("100+"). */
const COUNT_LIMIT = 100;

const payoutStatusValidator = v.union(v.literal("pending"), v.literal("paid"));

/** One payout in the admin list. */
const PayoutRowValidator = v.object({
  payoutId: v.id("sellerPayouts"),
  lotId: v.id("lots"),
  lotTitle: v.string(),
  lotNumber: v.optional(v.number()),
  auctionTitle: v.optional(v.string()),
  photo: v.union(v.string(), v.null()),
  sellerName: v.string(),
  salePrice: v.number(),
  commission: v.number(),
  commissionRate: v.optional(v.number()),
  vatRatePct: v.number(),
  vat: v.number(),
  payout: v.number(),
  status: payoutStatusValidator,
  confirmedAt: v.number(),
  dueAt: v.number(),
  paidAt: v.optional(v.number()),
  paidReference: v.optional(v.string()),
  /** Display name of the admin who marked it paid. */
  paidByName: v.optional(v.string()),
});

const BoundedCountValidator = v.object({
  count: v.number(),
  capped: v.boolean(),
});

/**
 * One admin list row from a payout: the lot, sale and seller names and the
 * snapshot amounts. Reads only the lot, its sale and its first photo.
 *
 * @param ctx - Query context
 * @param payout - The payout row
 * @param names - Display names of the sellers and paying admins on the page
 * @returns The row
 */
async function toPayoutRow(
  ctx: QueryCtx,
  payout: Doc<"sellerPayouts">,
  names: Map<string, string>
) {
  const lot = await ctx.db.get("lots", payout.lotId);
  const [auction, images] = await Promise.all([
    lot?.auctionId
      ? ctx.db.get("auctions", lot.auctionId)
      : Promise.resolve(null),
    lot
      ? resolveImageUrls(ctx.storage, lot.images, { limit: 1 })
      : Promise.resolve(null),
  ]);
  return {
    payoutId: payout._id,
    lotId: payout.lotId,
    lotTitle: lot?.title ?? "Unknown lot",
    ...(lot?.lotNumber !== undefined && { lotNumber: lot.lotNumber }),
    ...(auction && { auctionTitle: auction.title }),
    photo: images ? firstPhoto(images) : null,
    sellerName: names.get(payout.sellerId) ?? "Unknown seller",
    salePrice: payout.salePrice,
    commission: payout.commission,
    ...(payout.commissionRate !== undefined && {
      commissionRate: payout.commissionRate,
    }),
    vatRatePct: payout.vatRatePct,
    vat: payout.vat,
    payout: payout.payout,
    status: payout.status,
    confirmedAt: payout.confirmedAt,
    dueAt: payout.dueAt,
    ...(payout.paidAt !== undefined && { paidAt: payout.paidAt }),
    ...(payout.paidReference !== undefined && {
      paidReference: payout.paidReference,
    }),
    ...(payout.paidBy !== undefined && {
      paidByName: names.get(payout.paidBy),
    }),
  };
}

/**
 * Admin: seller payouts with one status. Pending ones come oldest due first
 * (so overdue ones lead); paid ones newest transfer date first. At most
 * {@link PAGE_LIMIT} rows a page.
 */
export const listPayouts = query({
  args: {
    status: payoutStatusValidator,
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(PayoutRowValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
    pageStatus: v.optional(
      v.union(
        v.literal("SplitRequired"),
        v.literal("SplitRecommended"),
        v.null()
      )
    ),
    splitCursor: v.optional(v.union(v.string(), v.null())),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const opts = {
      ...args.paginationOpts,
      numItems: Math.min(Math.max(args.paginationOpts.numItems, 1), PAGE_LIMIT),
      maximumRowsRead: PAGE_LIMIT,
    };
    const result =
      args.status === "pending"
        ? await ctx.db
            .query("sellerPayouts")
            .withIndex("by_status_and_dueAt", (q) => q.eq("status", "pending"))
            .order("asc")
            .paginate(opts)
        : await ctx.db
            .query("sellerPayouts")
            .withIndex("by_status_and_paidAt", (q) => q.eq("status", "paid"))
            .order("desc")
            .paginate(opts);

    const names = await resolveDisplayNames(
      ctx,
      result.page.flatMap((payout) =>
        payout.paidBy === undefined
          ? [payout.sellerId]
          : [payout.sellerId, payout.paidBy]
      )
    );
    const page = await Promise.all(
      result.page.map((payout) => toPayoutRow(ctx, payout, names))
    );
    return { ...result, page };
  },
});

/**
 * Admin: how many payouts are due and paid (each counted up to
 * {@link COUNT_LIMIT}; `capped` means "100+"), and the payout days setting
 * for the "Due N days after buyer payment confirmation" note.
 */
export const getPayoutSummary = query({
  args: {},
  returns: v.object({
    pending: BoundedCountValidator,
    paid: BoundedCountValidator,
    payoutDays: v.number(),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const [pending, paid, payoutDays] = await Promise.all([
      countUpTo(
        ctx.db
          .query("sellerPayouts")
          .withIndex("by_status_and_dueAt", (q) => q.eq("status", "pending")),
        COUNT_LIMIT
      ),
      countUpTo(
        ctx.db
          .query("sellerPayouts")
          .withIndex("by_status_and_paidAt", (q) => q.eq("status", "paid")),
        COUNT_LIMIT
      ),
      getSellerPayoutDays(ctx),
    ]);
    return { pending, paid, payoutDays };
  },
});

/**
 * Admin: the seller has been paid. Needs the payout (it exists once the
 * buyer's payment is confirmed; for a sale confirmed before payouts were
 * recorded it is created here from that confirmation, in the same
 * transaction), the transfer date (not in the future, not
 * before confirmation, allowing five minutes of clock skew) and the bank
 * reference (trimmed, at most {@link MAX_PAYOUT_REFERENCE_LENGTH} characters).
 * Refused when it is already paid. Records the admin, writes the
 * `SELLER_PAYOUT_PAID` audit entry, and the seller gets an in-app notice.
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
