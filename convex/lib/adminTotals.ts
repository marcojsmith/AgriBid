/**
 * Maintained totals behind the admin fee and error screens (ADR 0050).
 *
 * Every `lotFees` and `errorReports` write that changes a total goes through
 * this module. A row that is included in the totals carries `counted: true`, so
 * the backfill counts each row once and a delete subtracts only what was added.
 * Money is held in whole cents.
 */

import type { WithoutSystemFields } from "convex/server";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/** Which screen a totals row belongs to. */
export type TotalsScope = Doc<"adminTotals">["scope"];

/** The status of an error report. */
export type ErrorReportStatus = Doc<"errorReports">["status"];

/**
 * A ledger amount as whole cents.
 *
 * @param amount - Rands
 * @returns Cents
 */
export function toCents(amount: number): number {
  return Math.round(amount * 100);
}

/**
 * Whether the backfill has finished, so the totals cover every row.
 *
 * @param ctx - Query or mutation context
 * @param scope - Which totals
 * @returns True when the totals may be served
 */
export async function areTotalsReady(
  ctx: QueryCtx,
  scope: TotalsScope
): Promise<boolean> {
  const marker = await ctx.db
    .query("adminTotals")
    .withIndex("by_scope_and_kind_and_key", (q) =>
      q.eq("scope", scope).eq("kind", "ready")
    )
    .first();
  return marker !== null;
}

/**
 * Records that the backfill has finished.
 *
 * @param ctx - Mutation context
 * @param scope - Which totals
 */
export async function markTotalsReady(
  ctx: MutationCtx,
  scope: TotalsScope
): Promise<void> {
  if (await areTotalsReady(ctx, scope)) return;
  await ctx.db.insert("adminTotals", {
    scope,
    kind: "ready",
    key: "",
    count: 0,
    amountCents: 0,
  });
}

/**
 * Every totals row of a scope. Bounded by the number of distinct keys: fee
 * names times two sides, or the four report statuses.
 *
 * @param ctx - Query or mutation context
 * @param scope - Which totals
 * @returns The rows
 */
export async function readTotals(
  ctx: QueryCtx,
  scope: TotalsScope
): Promise<Doc<"adminTotals">[]> {
  return await ctx.db
    .query("adminTotals")
    .withIndex("by_scope_and_kind_and_key", (q) =>
      q.eq("scope", scope).eq("kind", "total")
    )
    .collect();
}

/**
 * Removes a scope's totals, for when its whole table has been cleared.
 *
 * @param ctx - Mutation context
 * @param scope - Which totals
 */
export async function clearTotals(
  ctx: MutationCtx,
  scope: TotalsScope
): Promise<void> {
  for (const row of await readTotals(ctx, scope)) {
    await ctx.db.delete("adminTotals", row._id);
  }
}

/**
 * Adds to (or takes from) one totals row, removing it when nothing is left.
 *
 * @param ctx - Mutation context
 * @param target - Which row
 * @param target.scope - Which totals
 * @param target.key - Fee name or report status
 * @param target.appliedTo - Fee side
 * @param change - What to add
 * @param change.count - Rows added (negative to remove)
 * @param change.amountCents - Cents added
 * @param change.firstRowAt - Creation time of an added fee row
 * @returns The id of the totals row when this call created it
 */
async function addToTotal(
  ctx: MutationCtx,
  target: {
    scope: TotalsScope;
    key: string;
    appliedTo?: "buyer" | "seller";
  },
  change: { count: number; amountCents: number; firstRowAt?: number }
): Promise<Id<"adminTotals"> | null> {
  const matches = await ctx.db
    .query("adminTotals")
    .withIndex("by_scope_and_kind_and_key", (q) =>
      q.eq("scope", target.scope).eq("kind", "total").eq("key", target.key)
    )
    .collect();
  const current = matches.find((row) => row.appliedTo === target.appliedTo);

  if (!current) {
    if (change.count <= 0) return null;
    return await ctx.db.insert("adminTotals", {
      ...target,
      kind: "total",
      ...change,
    });
  }

  const count = current.count + change.count;
  if (count <= 0) {
    await ctx.db.delete("adminTotals", current._id);
    return null;
  }
  const firstRowAt =
    change.firstRowAt === undefined
      ? current.firstRowAt
      : Math.min(change.firstRowAt, current.firstRowAt ?? change.firstRowAt);
  await ctx.db.patch("adminTotals", current._id, {
    count,
    amountCents: current.amountCents + change.amountCents,
    firstRowAt,
  });
  return null;
}

/**
 * Includes a ledger row in the fee totals and marks it. Does nothing to a row
 * already counted.
 *
 * @param ctx - Mutation context
 * @param row - The stored row
 * @returns True when the row was added
 */
export async function countLotFee(
  ctx: MutationCtx,
  row: Doc<"lotFees">
): Promise<boolean> {
  if (row.counted) return false;
  await addToTotal(
    ctx,
    { scope: "lotFees", key: row.feeName, appliedTo: row.appliedTo },
    {
      count: 1,
      amountCents: toCents(row.calculatedAmount),
      firstRowAt: row._creationTime,
    }
  );
  await ctx.db.patch("lotFees", row._id, { counted: true });
  return true;
}

/**
 * Writes a fee ledger row and adds it to the totals. The only way production
 * code may insert into `lotFees`. It reads the row back only when it starts a
 * new total, to keep settlement inside its transaction limits.
 *
 * @param ctx - Mutation context
 * @param fields - The row
 * @returns The row id
 */
export async function insertLotFee(
  ctx: MutationCtx,
  fields: Omit<WithoutSystemFields<Doc<"lotFees">>, "counted">
): Promise<Id<"lotFees">> {
  const id = await ctx.db.insert("lotFees", { ...fields, counted: true });
  const created = await addToTotal(
    ctx,
    { scope: "lotFees", key: fields.feeName, appliedTo: fields.appliedTo },
    { count: 1, amountCents: toCents(fields.calculatedAmount) }
  );
  if (created) {
    const row = await ctx.db.get("lotFees", id);
    await ctx.db.patch("adminTotals", created, {
      firstRowAt: row?._creationTime,
    });
  }
  return id;
}

/**
 * Deletes a fee ledger row and takes it out of the totals. The only way
 * production code may delete from `lotFees`, short of clearing the table.
 *
 * @param ctx - Mutation context
 * @param row - The stored row
 */
export async function deleteLotFee(
  ctx: MutationCtx,
  row: Doc<"lotFees">
): Promise<void> {
  if (row.counted) {
    await addToTotal(
      ctx,
      { scope: "lotFees", key: row.feeName, appliedTo: row.appliedTo },
      { count: -1, amountCents: -toCents(row.calculatedAmount) }
    );
  }
  await ctx.db.delete("lotFees", row._id);
}

/**
 * Adds one report of a status to the totals, or removes it.
 *
 * @param ctx - Mutation context
 * @param status - The report's status
 * @param count - 1 or -1
 */
async function addReport(
  ctx: MutationCtx,
  status: ErrorReportStatus,
  count: 1 | -1
): Promise<void> {
  await addToTotal(
    ctx,
    { scope: "errorReports", key: status },
    { count, amountCents: 0 }
  );
}

/**
 * Includes an error report in the totals and marks it. Does nothing to a row
 * already counted.
 *
 * @param ctx - Mutation context
 * @param row - The stored report
 * @returns True when the report was added
 */
export async function countErrorReport(
  ctx: MutationCtx,
  row: Doc<"errorReports">
): Promise<boolean> {
  if (row.counted) return false;
  await addReport(ctx, row.status, 1);
  await ctx.db.patch("errorReports", row._id, { counted: true });
  return true;
}

/**
 * Stores a new error report and adds it to the totals.
 *
 * @param ctx - Mutation context
 * @param fields - The report
 */
export async function insertErrorReport(
  ctx: MutationCtx,
  fields: Omit<WithoutSystemFields<Doc<"errorReports">>, "counted">
): Promise<void> {
  await ctx.db.insert("errorReports", { ...fields, counted: true });
  await addReport(ctx, fields.status, 1);
}

/**
 * Patches a report whose status may change, keeping the totals in step. The
 * only way to change a report's status.
 *
 * @param ctx - Mutation context
 * @param id - The report
 * @param fields - The new status and any GitHub details
 */
export async function patchErrorReport(
  ctx: MutationCtx,
  id: Id<"errorReports">,
  fields: Partial<
    Pick<Doc<"errorReports">, "status" | "githubIssueUrl" | "githubIssueNumber">
  >
): Promise<void> {
  const current = await ctx.db.get("errorReports", id);
  if (current?.counted && fields.status && fields.status !== current.status) {
    await addReport(ctx, current.status, -1);
    await addReport(ctx, fields.status, 1);
  }
  await ctx.db.patch("errorReports", id, fields);
}
