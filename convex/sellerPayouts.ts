/**
 * One-off maintenance for seller payouts (ADR 0020).
 *
 * Run once after deploying payout records:
 * `bunx convex run sellerPayouts:backfillLegacyPayouts '{}'`, then again with
 * `{"cursor": "<cursor>"}` until it returns `done: true`.
 */

import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import { createSellerPayout, getSellerPayoutByLot } from "./lib/sellerPayouts";

/** Confirmed payments read per call. */
const DEFAULT_BATCH = 100;
const MAX_BATCH = 200;

/**
 * Creates the payout record for every confirmed payment that has none, using
 * the payment's own `confirmedAt` (so the due date is confirmation + payout
 * days, as if it had been recorded then). Payments with no confirmation date,
 * or whose lot is gone or no longer sold, are skipped. Idempotent and batched:
 * pass back `cursor` until `done`.
 */
export const backfillLegacyPayouts = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  returns: v.object({
    created: v.number(),
    skipped: v.number(),
    cursor: v.string(),
    done: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const numItems = Math.min(
      Math.max(Math.floor(args.batchSize ?? DEFAULT_BATCH), 1),
      MAX_BATCH
    );
    const page = await ctx.db
      .query("lotPayments")
      .withIndex("by_status_and_updatedAt", (q) => q.eq("status", "confirmed"))
      .paginate({ cursor: args.cursor ?? null, numItems });

    let created = 0;
    let skipped = 0;
    for (const payment of page.page) {
      if (await getSellerPayoutByLot(ctx, payment.lotId)) continue;
      const lot = await ctx.db.get("lots", payment.lotId);
      if (payment.confirmedAt === undefined || lot?.status !== "sold") {
        skipped += 1;
        continue;
      }
      const row = await createSellerPayout(ctx, payment, payment.confirmedAt);
      if (row) created += 1;
      else skipped += 1;
    }
    return {
      created,
      skipped,
      cursor: page.continueCursor,
      done: page.isDone,
    };
  },
});
