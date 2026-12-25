/**
 * What the read API returns (ADR 0053). Every reply is built field by field
 * from public data, for an anonymous visitor: no drafts, no report-hidden
 * lots, no reserve, no person. The `returns` validators are the allow-list.
 */

import { v, type Infer } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internalQuery, type QueryCtx } from "./_generated/server";
import { publicCatalogueSaleCopy } from "./lib/catalogueSaleCopy";
import { lotCloseTime } from "./lib/lotClose";
import { SALE_VISIBLE_STATUSES } from "./lib/lotCounters";
import { publicLotCheck } from "./lib/lotVisibility";
import { provinceValidator } from "./lib/provinces";

const saleValidator = v.object({
  id: v.id("auctions"),
  title: v.string(),
  description: v.union(v.string(), v.null()),
  location: v.union(v.string(), v.null()),
  status: v.union(v.literal("published"), v.literal("closed")),
  startTime: v.number(),
  endTime: v.number(),
});

const lotValidator = v.object({
  id: v.id("lots"),
  saleId: v.union(v.id("auctions"), v.null()),
  lotNumber: v.union(v.number(), v.null()),
  title: v.string(),
  make: v.string(),
  model: v.string(),
  year: v.union(v.number(), v.null()),
  operatingHours: v.union(v.number(), v.null()),
  location: v.union(v.string(), v.null()),
  province: v.union(provinceValidator, v.null()),
  status: v.union(...SALE_VISIBLE_STATUSES.map((s) => v.literal(s))),
  startingPrice: v.number(),
  /** The leading bid, or the price it sold for. Null when not sold. */
  currentPrice: v.union(v.number(), v.null()),
  closesAt: v.union(v.number(), v.null()),
  soldAt: v.union(v.number(), v.null()),
});

/** A cursor this list did not issue. */
const BAD_CURSOR = "bad_cursor";

const pageArgs = {
  limit: v.number(),
  cursor: v.union(v.string(), v.null()),
};

/**
 * A sale as the API shows it.
 *
 * @param sale - The sale
 * @returns Its public fields, or null for a draft
 */
function toSale(sale: Doc<"auctions">): Infer<typeof saleValidator> | null {
  if (sale.status === "draft") return null;
  const copy = publicCatalogueSaleCopy(sale);
  return {
    id: sale._id,
    title: copy.title,
    description: copy.description ?? null,
    location: sale.location ?? null,
    status: sale.status,
    startTime: sale.startTime,
    endTime: sale.endTime,
  };
}

/**
 * Turns lots into API lots, leaving out any the public may not see.
 *
 * @param ctx - Query context
 * @param lots - The lots
 * @returns The visible ones, in order
 */
async function toLots(
  ctx: QueryCtx,
  lots: readonly Doc<"lots">[]
): Promise<Infer<typeof lotValidator>[]> {
  const isPublic = publicLotCheck(ctx);
  const rows = await Promise.all(
    lots.map(async (lot) => {
      const status = SALE_VISIBLE_STATUSES.find((s) => s === lot.status);
      if (!status || !(await isPublic(lot))) return null;
      const sale =
        status === "assigned" && lot.auctionId
          ? await ctx.db.get("auctions", lot.auctionId)
          : null;
      return {
        id: lot._id,
        saleId: lot.auctionId ?? null,
        lotNumber: lot.lotNumber ?? null,
        title: lot.title,
        make: lot.make,
        model: lot.model,
        year: lot.year > 0 ? lot.year : null,
        operatingHours: lot.operatingHours > 0 ? lot.operatingHours : null,
        location: lot.location || null,
        province: lot.province ?? null,
        status,
        startingPrice: lot.startingPrice,
        currentPrice: status === "unsold" ? null : lot.currentPrice,
        closesAt: sale ? lotCloseTime(lot, sale) : null,
        soldAt: status === "sold" ? (lot.settledAt ?? null) : null,
      };
    })
  );
  return rows.filter((row) => row !== null);
}

/** Published or closed sales, latest start first. */
export const listSales = internalQuery({
  args: {
    status: v.union(v.literal("published"), v.literal("closed")),
    ...pageArgs,
  },
  returns: v.union(
    v.literal(BAD_CURSOR),
    v.object({
      data: v.array(saleValidator),
      nextCursor: v.union(v.string(), v.null()),
    })
  ),
  handler: async (ctx, args) => {
    let result;
    try {
      result = await ctx.db
        .query("auctions")
        .withIndex("by_status_startTime", (q) => q.eq("status", args.status))
        .order("desc")
        .paginate({ numItems: args.limit, cursor: args.cursor });
    } catch (error) {
      if (args.cursor === null) throw error;
      return BAD_CURSOR;
    }
    return {
      data: result.page.map(toSale).filter((sale) => sale !== null),
      nextCursor: result.isDone ? null : result.continueCursor,
    };
  },
});

/** One published or closed sale. */
export const getSale = internalQuery({
  args: { id: v.string() },
  returns: v.union(saleValidator, v.null()),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("auctions", args.id);
    const sale = id && (await ctx.db.get("auctions", id));
    return sale ? toSale(sale) : null;
  },
});

/**
 * A page of a sale's public lots in lot-number order. A page can hold fewer
 * than `limit` when lots are hidden.
 */
export const listSaleLots = internalQuery({
  args: { id: v.string(), ...pageArgs },
  returns: v.union(
    v.null(),
    v.literal(BAD_CURSOR),
    v.object({
      data: v.array(lotValidator),
      nextCursor: v.union(v.string(), v.null()),
    })
  ),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("auctions", args.id);
    const sale = id && (await ctx.db.get("auctions", id));
    if (!sale || sale.status === "draft") return null;
    let result;
    try {
      result = await ctx.db
        .query("lots")
        // eslint-disable-next-line no-secrets/no-secrets -- an index name
        .withIndex("by_auctionId_lotNumber", (q) => q.eq("auctionId", sale._id))
        .paginate({ numItems: args.limit, cursor: args.cursor });
    } catch (error) {
      if (args.cursor === null) throw error;
      return BAD_CURSOR;
    }
    return {
      data: await toLots(ctx, result.page),
      nextCursor: result.isDone ? null : result.continueCursor,
    };
  },
});

/** One public lot. */
export const getLot = internalQuery({
  args: { id: v.string() },
  returns: v.union(lotValidator, v.null()),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("lots", args.id);
    const lot = id && (await ctx.db.get("lots", id));
    if (!lot) return null;
    const shown = await toLots(ctx, [lot]);
    return shown.length > 0 ? shown[0] : null;
  },
});
