/**
 * The record of lots that failed to settle: one `settlementFailures` row per
 * failing lot (ADR 0039). Only the database helpers live here.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { RUN_RECORD_INTERVAL_MS } from "./jobHealth";

/** The most rows the admin list shows and one clean-up reads. */
export const MAX_SETTLEMENT_FAILURE_ROWS = 100;
const MAX_ERROR_LENGTH = 300;

/**
 * Whether a row still describes its lot: the lot is `assigned`, and the failure
 * was first seen under the lot's present assignment. A lot that was taken out
 * of its sale and assigned again starts with a clean record.
 *
 * @param row - The failure row.
 * @param lot - The row's lot, or null when it is gone.
 * @returns True when the row is current.
 */
export function isCurrentFailure(
  row: Doc<"settlementFailures">,
  lot: Doc<"lots"> | null
): lot is Doc<"lots"> {
  return (
    lot?.status === "assigned" && row.firstFailedAt >= (lot.saleAssignedAt ?? 0)
  );
}

function findRow(ctx: QueryCtx | MutationCtx, lotId: Id<"lots">) {
  return ctx.db
    .query("settlementFailures")
    .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
    .unique();
}

/**
 * Records that an assigned lot failed to settle. An existing row is rewritten
 * only when the error text changed or it was last written
 * `RUN_RECORD_INTERVAL_MS` ago or more, because the settle job runs every
 * minute.
 *
 * @param ctx - Mutation context.
 * @param lot - The lot that failed.
 * @param error - The failure message, stored up to 300 characters.
 * @param now - When it failed.
 */
export async function recordSettlementFailure(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  error: string,
  now: number
): Promise<void> {
  const message = error.slice(0, MAX_ERROR_LENGTH);
  const row = await findRow(ctx, lot._id);
  if (!row) {
    await ctx.db.insert("settlementFailures", {
      lotId: lot._id,
      firstFailedAt: now,
      lastFailedAt: now,
      attempts: 1,
      error: message,
    });
    return;
  }
  const current = isCurrentFailure(row, lot);
  if (
    current &&
    row.error === message &&
    now - row.lastFailedAt < RUN_RECORD_INTERVAL_MS
  ) {
    return;
  }
  await ctx.db.patch("settlementFailures", row._id, {
    firstFailedAt: current ? row.firstFailedAt : now,
    lastFailedAt: now,
    attempts: current ? row.attempts + 1 : 1,
    error: message,
  });
}

/**
 * Removes a lot's failure row, if it has one.
 *
 * @param ctx - Mutation context.
 * @param lotId - The lot.
 */
export async function clearSettlementFailure(
  ctx: MutationCtx,
  lotId: Id<"lots">
): Promise<void> {
  const row = await findRow(ctx, lotId);
  if (row) await ctx.db.delete("settlementFailures", row._id);
}

/**
 * Removes rows that no longer describe their lot, whatever path settled or
 * moved it. Reads at most {@link MAX_SETTLEMENT_FAILURE_ROWS} rows, least
 * recently written first: a row that stops being rewritten moves to the front.
 *
 * @param ctx - Mutation context.
 */
export async function sweepSettlementFailures(ctx: MutationCtx): Promise<void> {
  const rows = await ctx.db
    .query("settlementFailures")
    .withIndex("by_lastFailedAt")
    .take(MAX_SETTLEMENT_FAILURE_ROWS);
  for (const row of rows) {
    const lot = await ctx.db.get("lots", row.lotId);
    if (!isCurrentFailure(row, lot)) {
      await ctx.db.delete("settlementFailures", row._id);
    }
  }
}
