/**
 * Backfill and checks for the admin fee and error totals (ADR 0051, runbook
 * `docs/runbooks/backfill-admin-totals.md`). All internal.
 */

import { v } from "convex/values";

import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import {
  areTotalsReady,
  countErrorReport,
  countLotFee,
  markTotalsReady,
  readTotals,
  toCents,
} from "./lib/adminTotals";

/** Ledger rows per backfill transaction. */
export const LOT_FEE_BACKFILL_BATCH = 200;
/** Reports per transaction: each can hold a long stack trace. */
export const ERROR_REPORT_PAGE = 50;

const batchArgs = {
  cursor: v.optional(v.union(v.string(), v.null())),
  added: v.optional(v.number()),
};
const batchResult = v.object({ isDone: v.boolean(), added: v.number() });

/**
 * Adds the ledger rows not yet counted to the fee totals, a batch at a time,
 * and marks the totals ready after the last batch. Safe to rerun.
 */
export const backfillLotFeeTotals = internalMutation({
  args: batchArgs,
  returns: batchResult,
  handler: async (ctx, args) => {
    const page = await ctx.db.query("lotFees").paginate({
      numItems: LOT_FEE_BACKFILL_BATCH,
      cursor: args.cursor ?? null,
    });
    let added = args.added ?? 0;
    for (const row of page.page) {
      if (await countLotFee(ctx, row)) added++;
    }
    if (page.isDone) {
      await markTotalsReady(ctx, "lotFees");
      console.warn(`Lot fee totals backfill done: ${String(added)} rows added`);
    } else {
      await ctx.scheduler.runAfter(
        0,
        internal.adminTotals.backfillLotFeeTotals,
        { cursor: page.continueCursor, added }
      );
    }
    return { isDone: page.isDone, added };
  },
});

/**
 * Adds the error reports not yet counted to the status totals, a batch at a
 * time, and marks the totals ready after the last batch. Safe to rerun.
 */
export const backfillErrorReportTotals = internalMutation({
  args: batchArgs,
  returns: batchResult,
  handler: async (ctx, args) => {
    const page = await ctx.db.query("errorReports").paginate({
      numItems: ERROR_REPORT_PAGE,
      cursor: args.cursor ?? null,
    });
    let added = args.added ?? 0;
    for (const row of page.page) {
      if (await countErrorReport(ctx, row)) added++;
    }
    if (page.isDone) {
      await markTotalsReady(ctx, "errorReports");
      console.warn(
        `Error report totals backfill done: ${String(added)} reports added`
      );
    } else {
      await ctx.scheduler.runAfter(
        0,
        internal.adminTotals.backfillErrorReportTotals,
        { cursor: page.continueCursor, added }
      );
    }
    return { isDone: page.isDone, added };
  },
});

/**
 * Compares the fee totals with a recount of the ledger, in one snapshot.
 * `nonCentRows` are rows whose amount is not a whole number of cents, which the
 * totals hold rounded.
 */
export const verifyLotFeeTotals = internalQuery({
  args: {},
  returns: v.object({
    ready: v.boolean(),
    matches: v.boolean(),
    rows: v.number(),
    uncounted: v.number(),
    nonCentRows: v.number(),
    recountCents: v.number(),
    totalsCents: v.number(),
    mismatches: v.array(v.string()),
  }),
  handler: async (ctx) => {
    const rows = await ctx.db.query("lotFees").collect();
    const totals = await readTotals(ctx, "lotFees");

    // Per fee name and side: [rows, cents] in the ledger minus in the totals.
    const difference = new Map<string, [number, number]>();
    const add = (name: string, side: string, count: number, cents: number) => {
      const key = `${name} (${side})`;
      const [c, a] = difference.get(key) ?? [0, 0];
      difference.set(key, [c + count, a + cents]);
    };
    let uncounted = 0;
    let nonCentRows = 0;
    let recountCents = 0;
    for (const row of rows) {
      const cents = toCents(row.calculatedAmount);
      recountCents += cents;
      if (!row.counted) uncounted++;
      if (Math.abs(row.calculatedAmount * 100 - cents) > 1e-6) nonCentRows++;
      add(row.feeName, row.appliedTo, 1, cents);
    }
    let totalsCents = 0;
    for (const total of totals) {
      totalsCents += total.amountCents;
      add(total.key, total.appliedTo ?? "", -total.count, -total.amountCents);
    }
    const mismatches = [...difference]
      .filter(([, [count, cents]]) => count !== 0 || cents !== 0)
      .map(
        ([key, [count, cents]]) =>
          `${key}: ${String(count)} rows, ${String(cents)} cents`
      );
    return {
      ready: await areTotalsReady(ctx, "lotFees"),
      matches: mismatches.length === 0,
      rows: rows.length,
      uncounted,
      nonCentRows,
      recountCents,
      totalsCents,
      mismatches,
    };
  },
});

const statusCounts = v.object({
  pending: v.number(),
  processing: v.number(),
  completed: v.number(),
  failed: v.number(),
});

/** One page of the error report recount. */
export const recountErrorReportPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({
    counts: statusCounts,
    uncounted: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("errorReports")
      .paginate({ numItems: ERROR_REPORT_PAGE, cursor: args.cursor });
    const counts = { pending: 0, processing: 0, completed: 0, failed: 0 };
    let uncounted = 0;
    for (const report of page.page) {
      counts[report.status]++;
      if (!report.counted) uncounted++;
    }
    return {
      counts,
      uncounted,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** The stored error report totals. */
export const storedErrorReportTotals = internalQuery({
  args: {},
  returns: v.object({ ready: v.boolean(), counts: statusCounts }),
  handler: async (ctx) => {
    const counts = { pending: 0, processing: 0, completed: 0, failed: 0 };
    for (const total of await readTotals(ctx, "errorReports")) {
      counts[total.key as keyof typeof counts] = total.count;
    }
    return { ready: await areTotalsReady(ctx, "errorReports"), counts };
  },
});

/**
 * Compares the error report totals with a recount read in pages. Reports
 * written while it runs can show as a mismatch: run it again.
 */
export const verifyErrorReportTotals = internalAction({
  args: {},
  returns: v.object({
    ready: v.boolean(),
    matches: v.boolean(),
    uncounted: v.number(),
    recount: statusCounts,
    totals: statusCounts,
  }),
  handler: async (ctx) => {
    const recount = { pending: 0, processing: 0, completed: 0, failed: 0 };
    let uncounted = 0;
    let cursor: string | null = null;
    let isDone = false;
    while (!isDone) {
      const page: {
        counts: typeof recount;
        uncounted: number;
        isDone: boolean;
        continueCursor: string;
      } = await ctx.runQuery(internal.adminTotals.recountErrorReportPage, {
        cursor,
      });
      recount.pending += page.counts.pending;
      recount.processing += page.counts.processing;
      recount.completed += page.counts.completed;
      recount.failed += page.counts.failed;
      uncounted += page.uncounted;
      cursor = page.continueCursor;
      isDone = page.isDone;
    }
    const stored: { ready: boolean; counts: typeof recount } =
      await ctx.runQuery(internal.adminTotals.storedErrorReportTotals, {});
    const matches =
      recount.pending === stored.counts.pending &&
      recount.processing === stored.counts.processing &&
      recount.completed === stored.counts.completed &&
      recount.failed === stored.counts.failed;
    return {
      ready: stored.ready,
      matches,
      uncounted,
      recount,
      totals: stored.counts,
    };
  },
});
