/**
 * The one rule for who may read, or act on, a lot by its id. A caller who is
 * refused gets the same answer as for a lot that does not exist.
 */

import { getAuthenticatedProfile } from "./auth";
import { SALE_VISIBLE_STATUSES } from "./lotCounters";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** Reads a sale by id. */
type ReadSale = (id: Id<"auctions">) => Promise<Doc<"auctions"> | null>;

/**
 * {@link isLotWithheld} with the sale read supplied by the caller.
 *
 * @param lot - The lot
 * @param readSale - Reads the lot's sale
 * @returns True when the lot is hidden or belongs to an unpublished sale
 */
async function isWithheld(
  lot: Doc<"lots">,
  readSale: ReadSale
): Promise<boolean> {
  if (lot.hiddenByFlags === true) return true;
  if (lot.auctionId === undefined) return false;
  const auction = await readSale(lot.auctionId);
  return auction === null || auction.status === "draft";
}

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
  return await isWithheld(lot, (id) => ctx.db.get("auctions", id));
}

/**
 * Reads each sale at most once.
 *
 * @param ctx - Query context
 * @returns A caching sale reader
 */
function cachedSaleReader(ctx: QueryCtx): ReadSale {
  const sales = new Map<Id<"auctions">, ReturnType<ReadSale>>();
  return (id) => {
    const sale = sales.get(id) ?? ctx.db.get("auctions", id);
    sales.set(id, sale);
    return sale;
  };
}

/**
 * Whether anyone, signed in or not, may see a lot: it has a public status and
 * is not withheld (see {@link isLotWithheld}). Each sale is read once.
 *
 * @param ctx - Query context
 * @returns The check for a lot
 */
export function publicLotCheck(
  ctx: QueryCtx
): (lot: Doc<"lots">) => Promise<boolean> {
  const readSale = cachedSaleReader(ctx);
  return async (lot) =>
    SALE_VISIBLE_STATUSES.some((s) => s === lot.status) &&
    !(await isWithheld(lot, readSale));
}

/**
 * The {@link canViewLot} rule for any number of lots: the caller is read at
 * most once, and each sale once.
 *
 * @param ctx - Query context
 * @returns Whether the caller may see a given lot
 */
function lotCheck(ctx: QueryCtx): (lot: Doc<"lots">) => Promise<boolean> {
  const isPublic = publicLotCheck(ctx);
  let caller: ReturnType<typeof getAuthenticatedProfile> | undefined;

  return async (lot) => {
    if (await isPublic(lot)) return true;

    caller ??= getAuthenticatedProfile(ctx);
    const auth = await caller;
    if (!auth?.profile) return false;
    if (auth.profile.role === "admin") return true;
    if (lot.sellerId === auth.authUser._id || lot.sellerId === auth.userId) {
      return true;
    }
    return lot.hiddenByFlags === true && lot.winnerId === auth.userId;
  };
}

/**
 * The lots of a list the caller may see (see {@link canViewLot}), in the same
 * order.
 *
 * @param ctx - Query context
 * @param lots - The lots
 * @returns The visible ones
 */
export async function visibleLots(
  ctx: QueryCtx,
  lots: readonly Doc<"lots">[]
): Promise<Doc<"lots">[]> {
  const allowed = await Promise.all(lots.map(lotCheck(ctx)));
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
  return await lotCheck(ctx)(lot);
}
