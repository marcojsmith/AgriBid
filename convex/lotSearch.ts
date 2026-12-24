/**
 * Internal functions that fill and check `lots.searchText` (ADR 0044). Run the
 * backfill and the check with the deployment's admin key; see
 * docs/runbooks/backfill-search-text.md.
 */

import { v } from "convex/values";

import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { buildLotSearchText, syncLotSearchText } from "./lib/lotSearchText";
import { isRetiredDemoLot } from "./lib/wbtImport";

/** Lots one batch reads and may rewrite; well inside the transaction limits. */
const BATCH_SIZE = 50;

/**
 * Adds or refreshes `searchText` on every lot, one batch at a time, scheduling
 * itself until done. Only `searchText` is written, and only when it differs,
 * so it is safe to run again.
 */
export const backfillSearchText = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    /** Running total of lots changed by earlier batches. */
    updatedBefore: v.optional(v.number()),
  },
  returns: v.object({ updated: v.number(), isDone: v.boolean() }),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("lots")
      .paginate({ numItems: BATCH_SIZE, cursor: args.cursor ?? null });
    let updated = args.updatedBefore ?? 0;
    for (const lot of page.page) {
      if (await syncLotSearchText(ctx, lot._id)) updated++;
    }
    if (page.isDone) {
      console.warn(
        `Search text backfill done: ${String(updated)} lots updated`
      );
    } else {
      await ctx.scheduler.runAfter(0, internal.lotSearch.backfillSearchText, {
        cursor: page.continueCursor,
        updatedBefore: updated,
      });
    }
    return { updated, isDone: page.isDone };
  },
});

/** Refreshes the lots of a renamed category, one batch at a time. */
export const refreshCategorySearchText = internalMutation({
  args: {
    categoryId: v.id("equipmentCategories"),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("lots")
      .withIndex("by_category", (q) => q.eq("categoryId", args.categoryId))
      .paginate({ numItems: BATCH_SIZE, cursor: args.cursor ?? null });
    for (const lot of page.page) {
      await syncLotSearchText(ctx, lot._id);
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.lotSearch.refreshCategorySearchText,
        { categoryId: args.categoryId, cursor: page.continueCursor }
      );
    }
    return null;
  },
});

const checkTotals = {
  lots: v.number(),
  /** Lots whose `searchText` is missing or out of date. */
  stale: v.number(),
  /** Titled only "Tractor" with no make, model or year: search cannot help. */
  titledOnlyTractor: v.number(),
  /** Of those, the imported ones. */
  titledOnlyTractorImported: v.number(),
};

/** One page of the check behind {@link verifySearchText}. */
export const checkSearchTextPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({
    ...checkTotals,
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("lots")
      .paginate({ numItems: BATCH_SIZE, cursor: args.cursor });
    let stale = 0;
    let titledOnlyTractor = 0;
    let titledOnlyTractorImported = 0;
    for (const lot of page.page) {
      const category = lot.categoryId
        ? await ctx.db.get("equipmentCategories", lot.categoryId)
        : null;
      if (lot.searchText !== buildLotSearchText(lot, category?.name)) stale++;
      if (
        lot.title.trim().toLowerCase() === "tractor" &&
        lot.make.trim() === "" &&
        lot.model.trim() === "" &&
        lot.year === 0
      ) {
        titledOnlyTractor++;
        if (lot.seedId !== undefined && !isRetiredDemoLot(lot)) {
          titledOnlyTractorImported++;
        }
      }
    }
    return {
      lots: page.page.length,
      stale,
      titledOnlyTractor,
      titledOnlyTractorImported,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** Counts, over every lot, what is stale and what search cannot help. */
export const verifySearchText = internalAction({
  args: {},
  returns: v.object(checkTotals),
  handler: async (ctx) => {
    const totals = {
      lots: 0,
      stale: 0,
      titledOnlyTractor: 0,
      titledOnlyTractorImported: 0,
    };
    let cursor: string | null = null;
    for (;;) {
      const page: {
        lots: number;
        stale: number;
        titledOnlyTractor: number;
        titledOnlyTractorImported: number;
        isDone: boolean;
        continueCursor: string;
      } = await ctx.runQuery(internal.lotSearch.checkSearchTextPage, {
        cursor,
      });
      totals.lots += page.lots;
      totals.stale += page.stale;
      totals.titledOnlyTractor += page.titledOnlyTractor;
      totals.titledOnlyTractorImported += page.titledOnlyTractorImported;
      if (page.isDone) return totals;
      cursor = page.continueCursor;
    }
  },
});
