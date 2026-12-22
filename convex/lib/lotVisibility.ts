/**
 * The one rule for who may read, or act on, a lot by its id. A caller who is
 * refused gets the same answer as for a lot that does not exist.
 */

import { getAuthenticatedProfile } from "./auth";
import { SALE_VISIBLE_STATUSES } from "./lotCounters";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/**
 * Whether a lot is withheld from the public because reports hid it or its sale
 * is not published yet (a draft, or a sale that no longer exists). A lot in no
 * sale is not withheld by this: unsold lots leave their sale and stay public.
 *
 * @param ctx - Query context
 * @param lot - The lot
 * @returns True when the lot is hidden or belongs to an unpublished sale
 */
export async function isLotWithheld(
  ctx: QueryCtx,
  lot: Doc<"lots">
): Promise<boolean> {
  if (lot.hiddenByFlags === true) return true;
  if (lot.auctionId === undefined) return false;
  const auction = await ctx.db.get("auctions", lot.auctionId);
  return auction === null || auction.status === "draft";
}

/**
 * The lots of a list the caller may see, in the same order.
 *
 * @param ctx - Query context
 * @param lots - The lots
 * @returns The visible ones
 */
export async function visibleLots(
  ctx: QueryCtx,
  lots: readonly Doc<"lots">[]
): Promise<Doc<"lots">[]> {
  const allowed = await Promise.all(lots.map((lot) => canViewLot(ctx, lot)));
  return lots.filter((_lot, i) => allowed[i]);
}

/**
 * Whether the caller may see a lot.
 *
 * Anyone: a lot with a public status that is not withheld (see
 * {@link isLotWithheld}). Otherwise only admins, the lot's seller and, for a
 * lot hidden by reports, its winner.
 *
 * @param ctx - Query context
 * @param lot - The lot
 * @returns True when the caller may see it
 */
export async function canViewLot(
  ctx: QueryCtx,
  lot: Doc<"lots">
): Promise<boolean> {
  const isPublicStatus = SALE_VISIBLE_STATUSES.some((s) => s === lot.status);
  if (isPublicStatus && !(await isLotWithheld(ctx, lot))) return true;

  const auth = await getAuthenticatedProfile(ctx);
  if (!auth?.profile) return false;
  if (auth.profile.role === "admin") return true;
  if (lot.sellerId === auth.authUser._id || lot.sellerId === auth.userId) {
    return true;
  }
  return lot.hiddenByFlags === true && lot.winnerId === auth.userId;
}
