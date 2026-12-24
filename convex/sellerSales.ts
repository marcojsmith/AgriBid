/**
 * Seller side of a sold lot (My listings → Sale details): the payout, whether
 * the buyer has paid, and the collection date the seller records. Owner only.
 * Nothing here returns the buyer's identity or the collection address.
 */

import { ConvexError, v } from "convex/values";

import { mutation, query } from "./_generated/server";
import { getSellerPayoutDays } from "./admin/platformSettings";
import { resolveFirstPhoto } from "./lib/photoViews";
import { getAuthWithProfile } from "./lib/auth";
import { publicCatalogueSaleTitle } from "./lib/catalogueSaleCopy";
import { getLotPaymentByLot } from "./lib/lotPayments";
import { getSellerPayoutByLot, livePayoutBreakdown } from "./lib/sellerPayouts";
import { sellerIdsOf } from "./myListings";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far ahead a collection date may be recorded. */
export const MAX_COLLECTION_AHEAD_DAYS = 90;

const payoutStatusValidator = v.union(
  /** The buyer has not paid yet (or AgriBid has not confirmed it). */
  v.object({ kind: v.literal("waiting_payment"), payoutDays: v.number() }),
  v.object({ kind: v.literal("pending"), dueAt: v.number() }),
  v.object({
    kind: v.literal("paid"),
    paidAt: v.number(),
    reference: v.string(),
  }),
  /** An older sale with no payment record. */
  v.object({ kind: v.literal("untracked") })
);

const SaleDetailsValidator = v.object({
  lotId: v.id("lots"),
  title: v.string(),
  lotNumber: v.optional(v.number()),
  auctionTitle: v.optional(v.string()),
  photo: v.union(v.string(), v.null()),
  payout: v.object({
    salePrice: v.number(),
    commission: v.number(),
    commissionRate: v.optional(v.number()),
    vatRatePct: v.number(),
    vat: v.number(),
    payout: v.number(),
  }),
  payoutStatus: payoutStatusValidator,
  buyerPayment: v.object({
    status: v.union(
      v.literal("awaiting"),
      v.literal("paid_claimed"),
      v.literal("confirmed"),
      v.literal("none")
    ),
    payBy: v.optional(v.number()),
    confirmedAt: v.optional(v.number()),
  }),
  collection: v.object({
    at: v.optional(v.number()),
    /** True once the buyer's payment is confirmed. */
    canRecord: v.boolean(),
  }),
});

/**
 * Seller: the sale details of one of the caller's sold lots. Null when the lot
 * is not the caller's or is not sold. Once the payout exists its snapshotted
 * amounts are shown; before that, the breakdown at today's rates.
 */
export const getMySaleDetails = query({
  args: { lotId: v.id("lots") },
  returns: v.union(SaleDetailsValidator, v.null()),
  handler: async (ctx, args) => {
    const ids = await sellerIdsOf(ctx);
    if (!ids) return null;
    const lot = await ctx.db.get("lots", args.lotId);
    if (lot?.status !== "sold" || !ids.includes(lot.sellerId)) return null;

    const [payment, payoutRow, auction, photo] = await Promise.all([
      getLotPaymentByLot(ctx, lot._id),
      getSellerPayoutByLot(ctx, lot._id),
      lot.auctionId
        ? ctx.db.get("auctions", lot.auctionId)
        : Promise.resolve(null),
      resolveFirstPhoto(ctx.storage, lot, "small"),
    ]);

    const payout = payoutRow
      ? {
          salePrice: payoutRow.salePrice,
          commission: payoutRow.commission,
          ...(payoutRow.commissionRate !== undefined && {
            commissionRate: payoutRow.commissionRate,
          }),
          vatRatePct: payoutRow.vatRatePct,
          vat: payoutRow.vat,
          payout: payoutRow.payout,
        }
      : await livePayoutBreakdown(ctx, lot, payment?.bid ?? lot.currentPrice);

    let payoutStatus;
    if (payoutRow?.status === "paid" && payoutRow.paidAt !== undefined) {
      payoutStatus = {
        kind: "paid" as const,
        paidAt: payoutRow.paidAt,
        reference: payoutRow.paidReference ?? "",
      };
    } else if (payoutRow) {
      payoutStatus = { kind: "pending" as const, dueAt: payoutRow.dueAt };
    } else if (payment?.status === "confirmed") {
      // Confirmed before payouts were recorded (the backfill writes the row):
      // due the usual number of days after the confirmation. Without a
      // confirmation date there is nothing to count from: untracked.
      payoutStatus =
        payment.confirmedAt === undefined
          ? { kind: "untracked" as const }
          : {
              kind: "pending" as const,
              dueAt:
                payment.confirmedAt + (await getSellerPayoutDays(ctx)) * DAY_MS,
            };
    } else if (payment) {
      payoutStatus = {
        kind: "waiting_payment" as const,
        payoutDays: await getSellerPayoutDays(ctx),
      };
    } else {
      payoutStatus = { kind: "untracked" as const };
    }

    return {
      lotId: lot._id,
      title: lot.title,
      ...(lot.lotNumber !== undefined && { lotNumber: lot.lotNumber }),
      ...(auction && { auctionTitle: publicCatalogueSaleTitle(auction) }),
      photo,
      payout,
      payoutStatus,
      buyerPayment: payment
        ? {
            status: payment.status,
            payBy: payment.payBy,
            ...(payment.confirmedAt !== undefined && {
              confirmedAt: payment.confirmedAt,
            }),
          }
        : { status: "none" as const },
      collection: {
        ...(payment?.collectionAt !== undefined && {
          at: payment.collectionAt,
        }),
        canRecord: payment?.status === "confirmed",
      },
    };
  },
});

/**
 * Seller: records (or changes) when the buyer collects a sold lot. Only the
 * lot's seller, only once AgriBid has confirmed the buyer's payment (the buyer
 * gets the seller's details then), and only a date from the day before
 * confirmation up to {@link MAX_COLLECTION_AHEAD_DAYS} days ahead.
 */
export const setCollectionDate = mutation({
  args: { lotId: v.id("lots"), collectionAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await getAuthWithProfile(ctx);
    if (!auth) throw new ConvexError("Not authenticated");
    const lot = await ctx.db.get("lots", args.lotId);
    const own =
      lot !== null &&
      (lot.sellerId === auth.userId || lot.sellerId === auth.authUser._id);
    // Same answer for "no such lot" and "someone else's".
    if (!own || lot.status !== "sold") {
      throw new ConvexError("Lot not found.");
    }
    const payment = await getLotPaymentByLot(ctx, lot._id);
    if (payment?.status !== "confirmed" || payment.confirmedAt === undefined) {
      throw new ConvexError(
        "You can add the collection date once the buyer's payment is confirmed."
      );
    }
    const now = Date.now();
    if (
      !Number.isFinite(args.collectionAt) ||
      args.collectionAt < payment.confirmedAt - DAY_MS ||
      args.collectionAt > now + MAX_COLLECTION_AHEAD_DAYS * DAY_MS
    ) {
      throw new ConvexError("Choose a collection date in the next 90 days.");
    }
    await ctx.db.patch("lotPayments", payment._id, {
      collectionAt: args.collectionAt,
      collectionRecordedAt: now,
      updatedAt: now,
    });
    return null;
  },
});
