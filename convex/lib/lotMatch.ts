/**
 * What it means for a lot to match a search and its filters. Browsing and
 * saved-search alerts (ADR 0050) share these, so they cannot disagree.
 */

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** The filters a lot list or a saved search can carry. */
export interface LotFilterArgs {
  make?: string;
  /** A category id as it came from the URL; one that matches nothing is fine. */
  categoryId?: string;
  minYear?: number;
  maxYear?: number;
  minPrice?: number;
  maxPrice?: number;
  maxHours?: number;
  /** Only lots of this sale. */
  auctionId?: Id<"auctions">;
}

/**
 * Whether a lot passes the filter arguments. The database filter of
 * {@link findLots} states the same rules; a test keeps the two in step.
 *
 * @param lot - The lot document to check
 * @param args - Filter arguments to match against
 * @returns True if the lot matches all filter criteria
 */
export function matchesLotFilter(
  lot: Doc<"lots">,
  args: LotFilterArgs
): boolean {
  if (args.auctionId !== undefined && lot.auctionId !== args.auctionId)
    return false;
  if (args.make !== undefined && lot.make !== args.make) return false;
  if (args.categoryId !== undefined && lot.categoryId !== args.categoryId)
    return false;
  // A stored year or hours value of 0 means "unknown" (imported lots, drafts):
  // it never matches a year range or an hours cap.
  if (
    (args.minYear !== undefined || args.maxYear !== undefined) &&
    lot.year === 0
  )
    return false;
  if (args.minYear !== undefined && lot.year < args.minYear) return false;
  if (args.maxYear !== undefined && lot.year > args.maxYear) return false;
  if (args.minPrice !== undefined && lot.currentPrice < args.minPrice)
    return false;
  if (args.maxPrice !== undefined && lot.currentPrice > args.maxPrice)
    return false;
  if (
    args.maxHours !== undefined &&
    (lot.operatingHours === 0 || lot.operatingHours > args.maxHours)
  )
    return false;
  return true;
}

/**
 * Lots of one status whose search text matches (ADR 0045). The equality
 * filters go into the index, so Convex's cap on search hits applies after them,
 * and no hit is spent on a lot outside them.
 *
 * @param ctx - Query context
 * @param search - The search term
 * @param status - The lot status
 * @param args - The make, category and sale to stay within
 * @returns The search query
 */
export function searchLotText(
  ctx: QueryCtx,
  search: string,
  status: Doc<"lots">["status"],
  args: LotFilterArgs
) {
  return ctx.db.query("lots").withSearchIndex("search_text", (q) => {
    let filtered = q.search("searchText", search).eq("status", status);
    if (args.make !== undefined) filtered = filtered.eq("make", args.make);
    if (args.categoryId !== undefined) {
      filtered = filtered.eq(
        "categoryId",
        args.categoryId as Id<"equipmentCategories">
      );
    }
    if (args.auctionId !== undefined) {
      filtered = filtered.eq("auctionId", args.auctionId);
    }
    return filtered;
  });
}
