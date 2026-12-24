/**
 * Reading the precomputed engagement ranking. Kept apart from `engagement.ts`,
 * which registers functions, so queries can import it on its own.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** The most sales ranked together. */
const FEATURED_MAX_SALES = 4;

/**
 * The top precomputed `engagementScores` rows of several sales (three for each
 * of at most {@link FEATURED_MAX_SALES}), best first: highest score, ties to
 * the lower lot number, then the lower id. A row's lot may have left the sale
 * or been hidden since the last refresh, so callers check it.
 *
 * @param ctx - Query context
 * @param auctionIds - The sales to rank together
 * @returns The rows, best first
 */
export async function topEngagementRows(
  ctx: QueryCtx,
  auctionIds: Id<"auctions">[]
): Promise<Doc<"engagementScores">[]> {
  const rows: Doc<"engagementScores">[] = [];
  for (const auctionId of auctionIds.slice(0, FEATURED_MAX_SALES)) {
    const top = await ctx.db
      .query("engagementScores")
      .withIndex("by_auctionId_and_score", (q) => q.eq("auctionId", auctionId))
      .order("desc")
      .take(3);
    rows.push(...top);
  }
  return rows.sort(
    (a, b) =>
      b.score - a.score ||
      (a.lotNumber ?? Number.MAX_SAFE_INTEGER) -
        (b.lotNumber ?? Number.MAX_SAFE_INTEGER) ||
      a.lotId.localeCompare(b.lotId)
  );
}
