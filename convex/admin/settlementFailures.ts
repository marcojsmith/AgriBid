/**
 * Admin view of lots that failed to settle, and the retry of one (ADR 0040).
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
  findSettlementFailure,
  isCurrentFailure,
  normaliseSettlementError,
} from "../lib/settlementFailures";

/** The most rows `list` looks at, to get past rows not yet cleaned up. */
const LIST_SCAN_LIMIT = 300;

/**
 * Admin: the lots that failed to settle and are still `assigned`, newest
 * write first, at most 100. Looks at up to 300 rows, so rows waiting to be
 * cleaned up do not hide failures; `capped` is true when there are, or may be,
 * more.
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
      .take(LIST_SCAN_LIMIT + 1);

    const current: { row: Doc<"settlementFailures">; lot: Doc<"lots"> }[] = [];
    for (const row of rows.slice(0, LIST_SCAN_LIMIT)) {
      if (current.length > MAX_SETTLEMENT_FAILURE_ROWS) break;
      const lot = await ctx.db.get("lots", row.lotId);
      if (isCurrentFailure(row, lot)) current.push({ row, lot });
    }

    const failures = await Promise.all(
      current
        .slice(0, MAX_SETTLEMENT_FAILURE_ROWS)
        .map(async ({ row, lot }) => {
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
      failures,
      capped:
        current.length > MAX_SETTLEMENT_FAILURE_ROWS ||
        rows.length > LIST_SCAN_LIMIT,
    };
  },
});

/**
 * Admin: try to settle one failed lot now. It needs a failure record under its
 * present assignment, and the settlement job must be able to pick it up
 * (`assigned`, in a published sale, past its close); otherwise the answer is
 * `not_due`. The job being switched off does not block it. The settlement is a
 * nested mutation, so a throw undoes all of it. The sale is not closed.
 * Audit-logged.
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
    const row = await findSettlementFailure(ctx, lotId);
    const failedLot = row !== null && isCurrentFailure(row, lot);
    const sale = lot?.auctionId
      ? await ctx.db.get("auctions", lot.auctionId)
      : null;
    if (!failedLot || !lot || !sale || !isLotDue(lot, sale, now)) {
      if (row && !failedLot) await clearSettlementFailure(ctx, lotId);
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
      const message = thrown instanceof Error ? thrown.message : String(thrown);
      console.error(`Could not settle lot ${lotId}: ${message}`);
      error = normaliseSettlementError(message);
    }

    if (error !== undefined) {
      try {
        await ctx.runMutation(
          internal.auctions.internal.syncSettlementFailures,
          {
            failures: [{ lotId, error }],
            now,
            force: true,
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
