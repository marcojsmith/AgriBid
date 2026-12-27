/**
 * Saved-search alerts (ADR 0050). `matchSale` walks the saved searches in
 * batches and queues one `matchSearch` each, so every search is matched in its
 * own transaction and one failure stops no other. Both can be run again for the
 * same sale: a lot already alerted is skipped.
 */

import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type QueryCtx } from "./_generated/server";
import { MAX_SALE_LOTS, SAVED_SEARCH_ALERT_BATCH } from "./constants";
import { publicCatalogueSaleTitle } from "./lib/catalogueSaleCopy";
import { lotCloseTime } from "./lib/lotClose";
import { matchesLotFilter, searchLotText } from "./lib/lotMatch";
import { publicLotCheck } from "./lib/lotVisibility";
import { notify } from "./lib/notify";

/**
 * Whether the searcher is the lot's seller, who may be recorded under either of
 * their ids (as in `lib/lotVisibility`).
 *
 * @param lot - The lot
 * @param search - The saved search
 * @returns True for the searcher's own lot
 */
function isOwnLot(lot: Doc<"lots">, search: Doc<"savedSearches">): boolean {
  return lot.sellerId === search.userId || lot.sellerId === search.authId;
}

/**
 * Queues a check of each saved search that had alerts on at `eventAt`. For one
 * added lot, searches its filters or seller rule out are not queued.
 */
export const matchSale = internalMutation({
  args: {
    auctionId: v.id("auctions"),
    /** The one lot added to a published sale; unset on publication. */
    lotId: v.optional(v.id("lots")),
    /** Searches saved after this are not told about these lots. */
    eventAt: v.number(),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const sale = await ctx.db.get("auctions", args.auctionId);
    if (sale?.status !== "published") return null;
    const added =
      args.lotId === undefined ? null : await ctx.db.get("lots", args.lotId);
    if (
      args.lotId !== undefined &&
      (added?.auctionId !== args.auctionId ||
        added.status !== "assigned" ||
        lotCloseTime(added, sale) <= Date.now() ||
        !(await publicLotCheck(ctx)(added)))
    ) {
      return null;
    }

    const { page, isDone, continueCursor } = await ctx.db
      .query("savedSearches")
      .withIndex("by_alertsEnabled", (q) =>
        q.eq("alertsEnabled", true).lte("_creationTime", args.eventAt)
      )
      .paginate({ cursor: args.cursor, numItems: SAVED_SEARCH_ALERT_BATCH });

    for (const search of page) {
      if (
        added &&
        (isOwnLot(added, search) || !matchesLotFilter(added, search))
      ) {
        continue;
      }
      await ctx.scheduler.runAfter(0, internal.savedSearchAlerts.matchSearch, {
        searchId: search._id,
        auctionId: args.auctionId,
        ...(args.lotId !== undefined && { lotId: args.lotId }),
      });
    }
    if (!isDone) {
      await ctx.scheduler.runAfter(0, internal.savedSearchAlerts.matchSale, {
        ...args,
        cursor: continueCursor,
      });
    }
    return null;
  },
});

/**
 * The sale's lots a search could match: what browsing would find for its term,
 * or all of them without one.
 *
 * @param ctx - Query context
 * @param search - The saved search
 * @param auctionId - The sale
 * @param lotId - Only this lot, when one was added
 * @returns The candidate lots, not yet filtered
 */
async function candidateLots(
  ctx: QueryCtx,
  search: Doc<"savedSearches">,
  auctionId: Id<"auctions">,
  lotId: Id<"lots"> | undefined
): Promise<Doc<"lots">[]> {
  if (search.search === undefined && lotId !== undefined) {
    const lot = await ctx.db.get("lots", lotId);
    return lot ? [lot] : [];
  }
  // Publication and additions hold a sale to `MAX_SALE_LOTS`.
  const lots =
    search.search === undefined
      ? await ctx.db
          .query("lots")
          .withIndex("by_status_auctionId", (q) =>
            q.eq("status", "assigned").eq("auctionId", auctionId)
          )
          .take(MAX_SALE_LOTS)
      : await searchLotText(ctx, search.search, "assigned", {
          make: search.make,
          categoryId: search.categoryId,
          auctionId,
        }).take(MAX_SALE_LOTS);
  return lotId === undefined ? lots : lots.filter((lot) => lot._id === lotId);
}

/**
 * Tells one search's owner about the sale's matching lots it has not alerted
 * before, in the one notice that search has for the sale.
 */
export const matchSearch = internalMutation({
  args: {
    searchId: v.id("savedSearches"),
    auctionId: v.id("auctions"),
    lotId: v.optional(v.id("lots")),
  },
  returns: v.null(),
  handler: async (ctx, { searchId, auctionId, lotId }) => {
    const search = await ctx.db.get("savedSearches", searchId);
    const sale = await ctx.db.get("auctions", auctionId);
    if (!search?.alertsEnabled || sale?.status !== "published") return null;

    const alerted = await ctx.db
      .query("savedSearchAlerts")
      .withIndex("by_searchId_and_auctionId", (q) =>
        q.eq("searchId", searchId).eq("auctionId", auctionId)
      )
      .unique();
    const seen = new Set(alerted?.lotIds);
    const isPublic = publicLotCheck(ctx);
    const now = Date.now();

    const fresh: Id<"lots">[] = [];
    for (const lot of await candidateLots(ctx, search, auctionId, lotId)) {
      if (
        !seen.has(lot._id) &&
        lot.status === "assigned" &&
        lot.auctionId === auctionId &&
        !isOwnLot(lot, search) &&
        lotCloseTime(lot, sale) > now &&
        matchesLotFilter(lot, search) &&
        (await isPublic(lot))
      ) {
        fresh.push(lot._id);
      }
    }
    if (fresh.length === 0) return null;

    const lotIds = [...seen, ...fresh];
    if (alerted) {
      await ctx.db.patch("savedSearchAlerts", alerted._id, { lotIds });
    } else {
      await ctx.db.insert("savedSearchAlerts", {
        searchId,
        auctionId,
        lotIds,
      });
    }
    await notify(ctx, {
      recipientId: search.userId,
      kind: "savedSearchMatch",
      target: { type: "sale", auctionId },
      snapshot: {
        searchName: search.name,
        count: lotIds.length,
        saleName: publicCatalogueSaleTitle(sale),
      },
      eventKey: `saved-search:${searchId}:${auctionId}`,
      onExisting: "refresh",
    });
    return null;
  },
});
