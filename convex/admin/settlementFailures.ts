/**
 * Admin view of lots that failed to settle, and the retry of one (ADR 0039).
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { logAudit } from "../admin_utils";
import { isLotDue } from "../auctions/settlement/settle";
import { requireAdmin } from "../lib/auth";
import {
  MAX_SETTLEMENT_FAILURE_ROWS,
  clearSettlementFailure,
  isCurrentFailure,
} from "../lib/settlementFailures";

/**
 * Admin: the lots that failed to settle and are still `assigned`, newest
 * failure first. Reads at most 101 rows with their lots and sales; `capped` is
 * true when there are more rows than were looked at.
 */
export const list = query({
  args: {},
  returns: v.object({
    failures: v.array(
      v.object({
        lotId: v.id("lots"),
        title: v.string(),
        lotNumber: v.union(v.number(), v.null()),
        saleTitle: v.union(v.string(), v.null()),
        error: v.string(),
        attempts: v.number(),
        firstFailedAt: v.number(),
        lastFailedAt: v.number(),
      })
    ),
    capped: v.boolean(),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const rows = await ctx.db
      .query("settlementFailures")
      .withIndex("by_lastFailedAt")
      .order("desc")
      .take(MAX_SETTLEMENT_FAILURE_ROWS + 1);
    const failures = await Promise.all(
      rows.slice(0, MAX_SETTLEMENT_FAILURE_ROWS).map(async (row) => {
        const lot = await ctx.db.get("lots", row.lotId);
        if (!isCurrentFailure(row, lot)) return null;
        const sale = lot.auctionId
          ? await ctx.db.get("auctions", lot.auctionId)
          : null;
        return {
          lotId: lot._id,
          title: lot.title,
          lotNumber: lot.lotNumber ?? null,
          saleTitle: sale?.title ?? null,
          error: row.error,
          attempts: row.attempts,
          firstFailedAt: row.firstFailedAt,
          lastFailedAt: row.lastFailedAt,
        };
      })
    );
    return {
      failures: failures.filter((failure) => failure !== null),
      capped: rows.length > MAX_SETTLEMENT_FAILURE_ROWS,
    };
  },
});

/**
 * Admin: try to settle one lot now. Only a lot the settlement job would pick up
 * is tried (`assigned`, in a published sale, past its close); the job being
 * switched off does not block it. The settlement is a nested mutation, so a
 * throw undoes all of it. Audit-logged.
 */
export const retry = mutation({
  args: { lotId: v.id("lots") },
  returns: v.union(
    v.object({
      outcome: v.literal("settled"),
      status: v.union(
        v.literal("sold"),
        v.literal("unsold"),
        v.literal("under_consideration"),
        v.literal("pending_review")
      ),
    }),
    v.object({ outcome: v.literal("not_due") }),
    v.object({ outcome: v.literal("failed"), error: v.string() })
  ),
  handler: async (ctx, { lotId }) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const audit = (outcome: string) =>
      logAudit(ctx, {
        action: "RETRY_SETTLEMENT",
        targetType: "lot",
        targetId: lotId,
        details: `Retried settlement: ${outcome}`,
      });

    const lot = await ctx.db.get("lots", lotId);
    const sale = lot?.auctionId
      ? await ctx.db.get("auctions", lot.auctionId)
      : null;
    if (!lot || !sale || !isLotDue(lot, sale, now)) {
      if (lot?.status !== "assigned") await clearSettlementFailure(ctx, lotId);
      await audit("not due");
      return { outcome: "not_due" as const };
    }

    let error: string | undefined;
    try {
      await ctx.runMutation(internal.auctions.internal.settleDueLot, {
        lotId,
        now,
      });
    } catch (thrown) {
      error = thrown instanceof Error ? thrown.message : String(thrown);
      console.error(`Could not settle lot ${lotId}: ${error}`);
    }

    if (error !== undefined) {
      try {
        await ctx.runMutation(
          internal.auctions.internal.syncSettlementFailures,
          {
            failures: [{ lotId, error }],
            now,
          }
        );
      } catch (recordError) {
        console.error("Could not record the settlement failure", recordError);
      }
      await audit("failed");
      return { outcome: "failed" as const, error };
    }

    await clearSettlementFailure(ctx, lotId);
    const settled: Doc<"lots"> | null = await ctx.db.get("lots", lotId);
    const status = settled?.status;
    if (
      status !== "sold" &&
      status !== "unsold" &&
      status !== "under_consideration" &&
      status !== "pending_review"
    ) {
      throw new Error(`Lot ${lotId} was not settled`);
    }
    await audit(status);
    return { outcome: "settled" as const, status };
  },
});
