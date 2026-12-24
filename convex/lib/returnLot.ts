/**
 * The lot a buyer started registering from: whether it is still worth sending
 * them back to it. Read by `getMyRegistration`, the approval notices and the
 * lot headline.
 */

import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { canViewLot } from "./lotVisibility";
import { lotCloseTime, type SaleCloseTiming } from "./lotClose";

/** Where the buyer's lot stands: still to be had, or not any more. */
export type ReturnLot =
  | {
      state: "open";
      lotId: Id<"lots">;
      lotNumber?: number;
      /** False until the sale opens: `placeBid` refuses before then. */
      started: boolean;
    }
  | { state: "gone" };

/** Validator matching {@link ReturnLot}. */
export const returnLotValidator = v.union(
  v.object({
    state: v.literal("open"),
    lotId: v.id("lots"),
    lotNumber: v.optional(v.number()),
    started: v.boolean(),
  }),
  v.object({ state: v.literal("gone") })
);

/**
 * Whether a lot can still be bid on, now or once its sale opens.
 *
 * @param lot - The lot
 * @param sale - The lot's sale, or null when it has none
 * @param now - The reference time (ms)
 * @returns True while the lot is assigned to a published sale that has not ended
 */
export function isLotStillOn(
  lot: Pick<Doc<"lots">, "status" | "extendedEndTime" | "lotNumber">,
  sale: (SaleCloseTiming & Pick<Doc<"auctions">, "status">) | null,
  now: number
): boolean {
  return (
    lot.status === "assigned" &&
    sale?.status === "published" &&
    now < lotCloseTime(lot, sale)
  );
}

/**
 * The stored lot as the caller may see it. A lot that has closed, been removed
 * or is withheld from the caller is `gone`, so nothing about it is returned.
 *
 * @param ctx - Query context; the caller is the buyer
 * @param lotId - The stored lot, if any
 * @returns Null when no lot was stored
 */
export async function getReturnLot(
  ctx: QueryCtx,
  lotId: Id<"lots"> | undefined
): Promise<ReturnLot | null> {
  if (lotId === undefined) return null;
  const lot = await ctx.db.get("lots", lotId);
  if (lot?.auctionId === undefined || !(await canViewLot(ctx, lot))) {
    return { state: "gone" };
  }
  const sale = await ctx.db.get("auctions", lot.auctionId);
  const now = Date.now();
  return sale && isLotStillOn(lot, sale, now)
    ? {
        state: "open",
        lotId: lot._id,
        lotNumber: lot.lotNumber,
        started: sale.startTime <= now,
      }
    : { state: "gone" };
}
