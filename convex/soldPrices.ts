/**
 * Sold-price history by make and model (ADR 0049). An admin setting decides
 * whether everyone or only signed-in users may read it, and every read here
 * enforces that. Only sold lots anyone may open are listed, and nothing about
 * the buyer, the seller or the bids is returned.
 */

import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";

import { query, type QueryCtx } from "./_generated/server";
import {
  getSoldPriceVisibility,
  soldPriceVisibilityValidator,
} from "./admin/platformSettings";
import { BROWSE_MAX_ROWS_READ } from "./constants";
import { publicLotCheck } from "./lib/lotVisibility";
import { resolveFirstPhoto } from "./lib/photoViews";
import { getViewer } from "./lib/viewer";

/** Most rows one page holds, whatever the caller asks for. */
export const SOLD_PRICE_PAGE_MAX = 50;
/** Most makes, or models of a make, offered to choose from. */
const CHOICES_CAP = 500;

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
      // In the query, so left-out rows do not leave a page short.
      .filter((q) =>
        q.and(
          q.neq(q.field("hiddenByFlags"), true),
          q.neq(q.field("model"), "")
        )
      )
      .paginate({
        ...args.paginationOpts,
        numItems: Math.min(args.paginationOpts.numItems, SOLD_PRICE_PAGE_MAX),
        maximumRowsRead: BROWSE_MAX_ROWS_READ,
      });

    const isPublic = publicLotCheck(ctx);
    const rows = await Promise.all(
      results.page.map(async (lot) => {
        if (!(await isPublic(lot))) return null;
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

/**
 * The first make after `after` that has a public sold lot with a model. Reads
 * the index from there, so the work does not grow with the lots of one make.
 *
 * @param ctx - Query context
 * @param isPublic - The public lot check
 * @param after - The previous make, "" to start
 * @returns The make, or null when there are no more
 */
async function nextMake(
  ctx: QueryCtx,
  isPublic: ReturnType<typeof publicLotCheck>,
  after: string
): Promise<string | null> {
  const lots = ctx.db
    .query("lots")
    .withIndex("by_status_and_make_and_model_and_settledAt", (q) =>
      q.eq("status", "sold").gt("make", after)
    )
    .filter((q) =>
      q.and(q.neq(q.field("hiddenByFlags"), true), q.neq(q.field("model"), ""))
    );
  for await (const lot of lots) {
    if (await isPublic(lot)) return lot.make;
  }
  return null;
}

/**
 * The first model of a make after `after` that has a public sold lot.
 *
 * @param ctx - Query context
 * @param isPublic - The public lot check
 * @param make - The make
 * @param after - The previous model, "" to start
 * @returns The model, or null when there are no more
 */
async function nextModel(
  ctx: QueryCtx,
  isPublic: ReturnType<typeof publicLotCheck>,
  make: string,
  after: string
): Promise<string | null> {
  const lots = ctx.db
    .query("lots")
    .withIndex("by_status_and_make_and_model_and_settledAt", (q) =>
      q.eq("status", "sold").eq("make", make).gt("model", after)
    )
    .filter((q) => q.neq(q.field("hiddenByFlags"), true));
  for await (const lot of lots) {
    if (await isPublic(lot)) return lot.model;
  }
  return null;
}

/**
 * Collects choices by asking for the one after the last, up to the cap.
 *
 * @param next - Returns the choice after the given one, or null
 * @returns The choices in index order
 */
async function collectChoices(
  next: (after: string) => Promise<string | null>
): Promise<string[]> {
  const choices: string[] = [];
  let last = await next("");
  while (last !== null) {
    choices.push(last);
    if (choices.length >= CHOICES_CAP) break;
    last = await next(last);
  }
  return choices;
}

/** The makes that have sold prices to show. */
export const getSoldMakes = query({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    await requireAccess(ctx);
    const isPublic = publicLotCheck(ctx);
    return await collectChoices((after) => nextMake(ctx, isPublic, after));
  },
});

/** The models of a make that have sold prices to show. */
export const getSoldModels = query({
  args: { make: v.string() },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    await requireAccess(ctx);
    if (args.make === "") return [];
    const isPublic = publicLotCheck(ctx);
    return await collectChoices((after) =>
      nextModel(ctx, isPublic, args.make, after)
    );
  },
});
