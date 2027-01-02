/**
 * Sold-price history by make and model (ADR 0049). An admin setting decides
 * whether everyone or only signed-in users may read it, and every read here
 * enforces that. Only sold lots anyone may open are listed, never demo sales,
 * and nothing about the buyer, the seller or the bids is returned.
 */

import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";

import { query, type QueryCtx } from "./_generated/server";
import {
  getSoldPriceVisibility,
  soldPriceVisibilityValidator,
} from "./admin/platformSettings";
import { BROWSE_MAX_ROWS_READ } from "./constants";
import { isDemoSale } from "./lib/accounting";
import { publicLotCheck } from "./lib/lotVisibility";
import { resolveFirstPhoto } from "./lib/photoViews";
import { getViewer } from "./lib/viewer";
import { DEMO_BIDDER_PREFIX, DEMO_CATALOGUE_SEED_PREFIX } from "./lib/demoData";
import type { Doc } from "./_generated/dataModel";

/** Most rows one page holds, whatever the caller asks for. */
export const SOLD_PRICE_PAGE_MAX = 50;
/** Most makes, or models of a make, offered to choose from. */
const CHOICES_CAP = 500;

/**
 * The first string after every string starting with `prefix`.
 *
 * @param prefix - A non-empty prefix
 * @returns The exclusive upper bound of the prefix's range
 */
function afterPrefix(prefix: string): string {
  const last = prefix.charCodeAt(prefix.length - 1);
  return prefix.slice(0, -1) + String.fromCharCode(last + 1);
}

/**
 * The check a row must pass to be listed: anyone may open the lot, and it is
 * neither a demo catalogue lot nor one a demo bidder won.
 *
 * @param ctx - Query context
 * @returns The check for a sold lot
 */
function listedLotCheck(ctx: QueryCtx): (lot: Doc<"lots">) => Promise<boolean> {
  const isPublic = publicLotCheck(ctx);
  return async (lot) =>
    lot.seedId?.startsWith(DEMO_CATALOGUE_SEED_PREFIX) !== true &&
    !isDemoSale(lot, null) &&
    (await isPublic(lot));
}

const soldPriceValidator = v.object({
  lotId: v.id("lots"),
  title: v.string(),
  make: v.string(),
  model: v.string(),
  /** Null when unknown. */
  year: v.union(v.number(), v.null()),
  soldPrice: v.number(),
  /** Null on old lots with no recorded sale date; those come last. */
  soldAt: v.union(v.number(), v.null()),
  image: v.union(v.string(), v.null()),
});

/**
 * The visibility setting and whether this caller may read the history.
 *
 * @param ctx - Query context
 * @returns The setting and the answer for the caller
 */
async function readAccess(ctx: QueryCtx) {
  const visibility = await getSoldPriceVisibility(ctx);
  const canView =
    visibility === "everyone" || (await getViewer(ctx)).userId !== null;
  return { visibility, canView };
}

/**
 * Refuses a caller who may not read the history, so a refusal is never
 * mistaken for an empty result.
 *
 * @param ctx - Query context
 * @throws ConvexError with code `SIGN_IN_REQUIRED`
 */
async function requireAccess(ctx: QueryCtx): Promise<void> {
  if (!(await readAccess(ctx)).canView) {
    throw new ConvexError({
      code: "SIGN_IN_REQUIRED",
      message: "Sign in to see sold prices.",
    });
  }
}

/**
 * Public: who may read sold prices, for screens to choose what to show. The
 * sold-price pages may be indexed and listed in the sitemap only when
 * `visibility` is "everyone".
 */
export const getSoldPriceAccess = query({
  args: {},
  returns: v.object({
    visibility: soldPriceVisibilityValidator,
    canView: v.boolean(),
  }),
  handler: readAccess,
});

/**
 * One page of sold prices for a make, optionally one model, newest sale first.
 * Lots with no make or no model are never listed.
 */
export const getSoldPrices = query({
  args: {
    make: v.string(),
    model: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(soldPriceValidator),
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
    await requireAccess(ctx);
    const { make, model } = args;
    if (make === "" || model === "") {
      return { page: [], isDone: true, continueCursor: "" };
    }

    // Every draft sale, as browsing reads them (`auctions/queries/browse`).
    const draftSales = await ctx.db
      .query("auctions")
      .withIndex("by_status", (q) => q.eq("status", "draft"))
      .collect();
    const lots = ctx.db.query("lots");
    const range =
      model === undefined
        ? lots.withIndex("by_status_and_make_and_settledAt", (q) =>
            q.eq("status", "sold").eq("make", make)
          )
        : lots.withIndex("by_status_and_make_and_model_and_settledAt", (q) =>
            q.eq("status", "sold").eq("make", make).eq("model", model)
          );
    const results = await range
      .order("desc")
      // Left out in the query, so they do not leave a page short.
      .filter((q) => {
        const seedId = q.field("seedId");
        const winnerId = q.field("winnerId");
        return q.and(
          q.neq(q.field("hiddenByFlags"), true),
          q.neq(q.field("model"), ""),
          ...draftSales.map((sale) => q.neq(q.field("auctionId"), sale._id)),
          // Missing values are named: `convex-test` does not sort them first.
          q.or(
            q.eq(seedId, undefined),
            q.lt(seedId, DEMO_CATALOGUE_SEED_PREFIX),
            q.gte(seedId, afterPrefix(DEMO_CATALOGUE_SEED_PREFIX))
          ),
          q.or(
            q.eq(winnerId, undefined),
            q.eq(winnerId, null),
            q.lt(winnerId, DEMO_BIDDER_PREFIX),
            q.gte(winnerId, afterPrefix(DEMO_BIDDER_PREFIX))
          )
        );
      })
      .paginate({
        ...args.paginationOpts,
        numItems: Math.min(args.paginationOpts.numItems, SOLD_PRICE_PAGE_MAX),
        maximumRowsRead: BROWSE_MAX_ROWS_READ,
      });

    // Also drops a lot whose sale no longer exists, which the query cannot.
    const isListed = listedLotCheck(ctx);
    const rows = await Promise.all(
      results.page.map(async (lot) => {
        if (!(await isListed(lot))) return null;
        return {
          lotId: lot._id,
          title: lot.title,
          make: lot.make,
          model: lot.model,
          year: lot.year > 0 ? lot.year : null,
          soldPrice: lot.currentPrice,
          soldAt: lot.settledAt ?? null,
          image: await resolveFirstPhoto(ctx.storage, lot, "small"),
        };
      })
    );

    return { ...results, page: rows.filter((row) => row !== null) };
  },
});

/** Rows a list of choices may still read. */
interface ReadBudget {
  rows: number;
}

/** A scan that stopped at the read limit, before it could answer. */
const OUT_OF_BUDGET = "out_of_budget";

/**
 * The first listed lot of an index range, reading no further than the budget.
 *
 * @param lots - The range
 * @param isListed - The listed lot check
 * @param budget - Rows left, reduced by the rows read
 * @returns The lot, null when the range has none, or {@link OUT_OF_BUDGET}
 */
async function firstListed(
  lots: AsyncIterable<Doc<"lots">>,
  isListed: ReturnType<typeof listedLotCheck>,
  budget: ReadBudget
): Promise<Doc<"lots"> | null | typeof OUT_OF_BUDGET> {
  for await (const lot of lots) {
    if (budget.rows <= 0) return OUT_OF_BUDGET;
    budget.rows -= 1;
    if (await isListed(lot)) return lot;
  }
  return null;
}

/**
 * The makes that have sold prices to show. `partial` is true when the read or
 * list limit was reached, so some may be missing.
 */
export const getSoldMakes = query({
  args: {},
  returns: v.object({ makes: v.array(v.string()), partial: v.boolean() }),
  handler: async (ctx) => {
    await requireAccess(ctx);
    const isListed = listedLotCheck(ctx);
    const budget: ReadBudget = { rows: BROWSE_MAX_ROWS_READ };
    const makes: string[] = [];
    let after = "";
    while (makes.length < CHOICES_CAP) {
      const next = await ctx.db
        .query("lots")
        .withIndex("by_status_and_make_and_model_and_settledAt", (q) =>
          q.eq("status", "sold").gt("make", after)
        )
        .first();
      if (!next) return { makes, partial: false };
      if (budget.rows <= 0) break;
      budget.rows -= 1;
      const make = next.make;
      after = make;
      // Starts after the make's lots with no model, however many there are.
      const found = await firstListed(
        ctx.db
          .query("lots")
          .withIndex("by_status_and_make_and_model_and_settledAt", (q) =>
            q.eq("status", "sold").eq("make", make).gt("model", "")
          ),
        isListed,
        budget
      );
      if (found === OUT_OF_BUDGET) break;
      if (found) makes.push(make);
    }
    return { makes, partial: true };
  },
});

/**
 * The models of a make that have sold prices to show. `partial` is true when
 * the read or list limit was reached, so some may be missing.
 */
export const getSoldModels = query({
  args: { make: v.string() },
  returns: v.object({ models: v.array(v.string()), partial: v.boolean() }),
  handler: async (ctx, args) => {
    await requireAccess(ctx);
    const models: string[] = [];
    if (args.make === "") return { models, partial: false };
    const isListed = listedLotCheck(ctx);
    const budget: ReadBudget = { rows: BROWSE_MAX_ROWS_READ };
    let after = "";
    while (models.length < CHOICES_CAP) {
      const found = await firstListed(
        ctx.db
          .query("lots")
          .withIndex("by_status_and_make_and_model_and_settledAt", (q) =>
            q.eq("status", "sold").eq("make", args.make).gt("model", after)
          ),
        isListed,
        budget
      );
      if (found === null) return { models, partial: false };
      if (found === OUT_OF_BUDGET) break;
      models.push(found.model);
      after = found.model;
    }
    return { models, partial: true };
  },
});
