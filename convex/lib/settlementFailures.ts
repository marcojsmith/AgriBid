/**
 * The record of lots that failed to settle: one `settlementFailures` row per
 * failing lot (ADR 0040). Only the database helpers live here.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { RUN_RECORD_INTERVAL_MS } from "./jobHealth";

/** The most rows the admin list returns and one clean-up reads. */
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

/**
 * The form of an error that is stored: the first line without Convex's request
 * id, which differs on every run, up to 300 characters.
 *
 * @param error - The raw failure message.
 * @returns The message to store or show.
 */
export function normaliseSettlementError(error: string): string {
  const [firstLine] = error
    .replace(/\[Request ID: [^\]]*\]/g, "")
    .trim()
    .split(/\r?\n/, 1);
  return firstLine.slice(0, MAX_ERROR_LENGTH);
}

/**
 * Reads a lot's failure row.
 *
 * @param ctx - Query or mutation context.
 * @param lotId - The lot.
 * @returns The row, or null.
 */
export function findSettlementFailure(
  ctx: QueryCtx | MutationCtx,
  lotId: Id<"lots">
) {
  return ctx.db
    .query("settlementFailures")
    .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
    .unique();
}

/**
 * Records that an assigned lot failed to settle. A current row is rewritten
 * only when it was last written `RUN_RECORD_INTERVAL_MS` ago or more, whatever
 * the error says, because the settle job runs every minute. A row from an
 * earlier assignment is started again at once.
 *
 * @param ctx - Mutation context.
 * @param lot - The lot that failed.
 * @param error - The failure message.
 * @param now - When it failed.
 * @param force - Rewrite even a recently written row (an admin's retry).
 */
export async function recordSettlementFailure(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  error: string,
  now: number,
  force = false
): Promise<void> {
  const message = normaliseSettlementError(error);
  const row = await findSettlementFailure(ctx, lot._id);
  if (!row) {
    await ctx.db.insert("settlementFailures", {
      lotId: lot._id,
      firstFailedAt: now,
      lastFailedAt: now,
      checkedAt: now,
      attempts: 1,
      error: message,
    });
    return;
  }
  const current = isCurrentFailure(row, lot);
  if (current && !force && now - row.lastFailedAt < RUN_RECORD_INTERVAL_MS) {
    return;
  }
  await ctx.db.patch("settlementFailures", row._id, {
    firstFailedAt: current ? row.firstFailedAt : now,
    lastFailedAt: now,
    checkedAt: now,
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
  const row = await findSettlementFailure(ctx, lotId);
  if (row) await ctx.db.delete("settlementFailures", row._id);
}

/**
 * Removes rows that no longer describe their lot, whatever path settled or
 * moved it. Checks at most {@link MAX_SETTLEMENT_FAILURE_ROWS} rows not checked
 * for `RUN_RECORD_INTERVAL_MS`, longest unchecked first, and stamps the current
 * ones, so every row gets its turn however many there are.
 *
 * @param ctx - Mutation context.
 * @param now - The current time.
 */
export async function sweepSettlementFailures(
  ctx: MutationCtx,
  now: number
): Promise<void> {
  const rows = await ctx.db
    .query("settlementFailures")
    .withIndex("by_checkedAt", (q) =>
      q.lte("checkedAt", now - RUN_RECORD_INTERVAL_MS)
    )
    .take(MAX_SETTLEMENT_FAILURE_ROWS);
  for (const row of rows) {
    const lot = await ctx.db.get("lots", row.lotId);
    if (isCurrentFailure(row, lot)) {
      await ctx.db.patch("settlementFailures", row._id, { checkedAt: now });
    } else {
      await ctx.db.delete("settlementFailures", row._id);
    }
  }
}
