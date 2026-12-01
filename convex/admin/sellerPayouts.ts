/**
 * Admin side of seller payouts (ADR 0021): Finance → Payouts. The due list
 * (oldest due first), the paid history (newest transfer first, ADR 0023), the
 * tab counts and the one write, "Mark paid" with the transfer date and
 * reference. Every amount is the snapshot on the `sellerPayouts` row, never
 * recomputed from today's settings, so it equals the seller's Sale details.
 * Nothing here returns bank details, ID numbers or addresses.
 */

import { ConvexError, v, type Infer } from "convex/values";
import { paginationOptsValidator } from "convex/server";

import type { Doc } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { countUpTo, logAudit } from "../admin_utils";
import { resolveImageUrls } from "../auctions/helpers";
import {
  MAX_PAYOUT_REFERENCE_LENGTH,
  PAYOUT_ALREADY_PAID_MESSAGE,
} from "../constants";
import { requireAdmin } from "../lib/auth";
import { formatRandToCent } from "../lib/money";
import { notifyUser } from "../lib/notify";
import { checkPaidOn, paidAtForDate } from "../lib/sastDay";
import { getLotPaymentByLot } from "../lib/lotPayments";
import { createSellerPayout, getSellerPayoutByLot } from "../lib/sellerPayouts";
import { resolveDisplayNames } from "../lib/userNames";
import { firstPhoto } from "../myListings";
import { getSellerPayoutDays } from "./platformSettings";

/** The most rows one page returns ("Show more" asks for the next). */
const PAGE_LIMIT = 50;
/** Tab counts stop here ("100+"). */
const COUNT_LIMIT = 100;
/** Confirmed payments checked for a missing payout record, newest first. */
const ISSUE_SCAN_LIMIT = 200;
/** The most "Needs attention" rows returned. */
const ISSUE_LIMIT = 20;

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

/** Why a confirmed buyer payment has no payout record. */
const issueReasonValidator = v.union(
  /** Confirmed without a date: there is nothing to count the due date from. */
  v.literal("no_confirmation_date"),
  /** The lot was deleted. */
  v.literal("lot_missing"),
  /** The lot is no longer marked sold. */
  v.literal("lot_not_sold"),
  /** Dated and sold, but no record was written (confirmed before payouts). */
  v.literal("not_recorded")
);

/**
 * Admin: confirmed buyer payments that have no payout record, newest
 * confirmation activity first, with why (read-only "Needs attention"; they
 * stay out of Mark paid until resolved). Checks the newest
 * {@link ISSUE_SCAN_LIMIT} confirmed payments and returns at most
 * {@link ISSUE_LIMIT}; `capped` says there may be more. Returns the lot and
 * the payment reference only: no buyer or seller identity.
 */
export const listPayoutIssues = query({
  args: {},
  returns: v.object({
    issues: v.array(
      v.object({
        paymentId: v.id("lotPayments"),
        lotId: v.id("lots"),
        lotTitle: v.string(),
        lotNumber: v.optional(v.number()),
        paymentReference: v.string(),
        confirmedAt: v.optional(v.number()),
        reason: issueReasonValidator,
      })
    ),
    capped: v.boolean(),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const payments = await ctx.db
      .query("lotPayments")
      .withIndex("by_status_and_updatedAt", (q) => q.eq("status", "confirmed"))
      .order("desc")
      .take(ISSUE_SCAN_LIMIT + 1);
    let capped = payments.length > ISSUE_SCAN_LIMIT;
    const issues = [];
    for (const payment of payments.slice(0, ISSUE_SCAN_LIMIT)) {
      if (await getSellerPayoutByLot(ctx, payment.lotId)) continue;
      if (issues.length === ISSUE_LIMIT) {
        capped = true;
        break;
      }
      const lot = await ctx.db.get("lots", payment.lotId);
      let reason: Infer<typeof issueReasonValidator>;
      if (!lot) reason = "lot_missing";
      else if (lot.status !== "sold") reason = "lot_not_sold";
      else if (payment.confirmedAt === undefined) {
        reason = "no_confirmation_date";
      } else reason = "not_recorded";
      issues.push({
        paymentId: payment._id,
        lotId: payment.lotId,
        lotTitle: lot?.title ?? "Unknown lot",
        ...(lot?.lotNumber !== undefined && { lotNumber: lot.lotNumber }),
        paymentReference: payment.reference,
        ...(payment.confirmedAt !== undefined && {
          confirmedAt: payment.confirmedAt,
        }),
        reason,
      });
    }
    return { issues, capped };
  },
});

/**
 * Admin: the seller has been paid. Needs the payout (it exists once the
 * buyer's payment is confirmed; for a sale confirmed before payouts were
 * recorded it is created here from that confirmation, in the same
 * transaction), the transfer date as a South African calendar date
 * (`paidOn`, "YYYY-MM-DD": no later than today in SAST, no earlier than the
 * SAST day of the buyer's confirmation) and the bank reference (trimmed, at
 * most {@link MAX_PAYOUT_REFERENCE_LENGTH} characters). The stored `paidAt` is
 * derived here: midday SAST on that day, kept between the confirmation and
 * now, so it always reads back as the chosen day (ADR 0023).
 * Refused when it is already paid. Records the admin, writes the
 * `SELLER_PAYOUT_PAID` audit entry, and the seller gets an in-app notice.
 */
export const markPayoutPaid = mutation({
  args: {
    lotId: v.id("lots"),
    /** The transfer date in SAST, "YYYY-MM-DD". */
    paidOn: v.string(),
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
      throw new ConvexError(PAYOUT_ALREADY_PAID_MESSAGE);
    }
    const reference = args.reference.trim();
    if (reference === "" || reference.length > MAX_PAYOUT_REFERENCE_LENGTH) {
      throw new ConvexError(
        `Enter the transfer reference (up to ${String(MAX_PAYOUT_REFERENCE_LENGTH)} characters).`
      );
    }
    const now = Date.now();
    switch (checkPaidOn(args.paidOn, payout.confirmedAt, now)) {
      case "invalid":
        throw new ConvexError("Choose the date of the transfer.");
      case "future":
        throw new ConvexError("The paid date can't be in the future.");
      case "before":
        throw new ConvexError("The paid date can't be before the buyer paid.");
      case "ok":
        break;
    }
    const paidAt = paidAtForDate(args.paidOn, payout.confirmedAt, now);

    const adminId = admin.userId ?? admin._id;
    await ctx.db.patch("sellerPayouts", payout._id, {
      status: "paid",
      paidAt,
      paidReference: reference,
      paidBy: adminId,
      updatedAt: now,
    });
    const lot = await ctx.db.get("lots", payout.lotId);
    await notifyUser(ctx, {
      recipientId: payout.sellerId,
      type: "success",
      title: "Payout paid",
      message: `We paid you ${formatRandToCent(payout.payout)} for ${lot?.title ?? "your lot"}. Reference ${reference}.`,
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
