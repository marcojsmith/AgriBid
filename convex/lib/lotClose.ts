/**
 * When a lot closes. A sale may set a gap (`auctions.lotCloseGapSeconds`): its
 * lots then close in lot-number order, lot 1 at the sale's end time and each
 * later number one gap after the one before. A soft-close extension on a lot
 * (`lots.extendedEndTime`) replaces its scheduled time and moves no other lot.
 * Every reader of a lot's close time goes through here (ADR 0043).
 *
 * @module lotClose
 */

import { ConvexError } from "convex/values";

import { getCounter } from "../admin_utils";
import { lotNumberCounterName } from "./lotCounters";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** The longest gap a sale may set between two lot closes. */
export const MAX_LOT_CLOSE_GAP_SECONDS = 10 * 60;

/**
 * How long after its end time a staggered sale can still have open lots:
 * over 1 000 lot numbers at the longest gap. Bounds reads of ended sales.
 */
export const STAGGER_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

/** What a sale says about its lots' close times. */
export type SaleCloseTiming = Pick<
  Doc<"auctions">,
  "endTime" | "lotCloseGapSeconds"
>;

/**
 * A lot's close before any soft-close extension. A lot with no number closes
 * with lot 1, at the sale's end time.
 *
 * @param lot - The lot
 * @param sale - The lot's sale
 * @returns The time in ms
 */
export function scheduledLotCloseTime(
  lot: Pick<Doc<"lots">, "lotNumber">,
  sale: SaleCloseTiming
): number {
  if (sale.lotCloseGapSeconds === undefined) return sale.endTime;
  const earlier = Math.max((lot.lotNumber ?? 1) - 1, 0);
  return sale.endTime + earlier * sale.lotCloseGapSeconds * 1000;
}

/**
 * The time bidding on a lot ends: its soft-close extension, else its scheduled
 * close.
 *
 * @param lot - The lot
 * @param sale - The lot's sale
 * @returns The time in ms
 */
export function lotCloseTime(
  lot: Pick<Doc<"lots">, "lotNumber" | "extendedEndTime">,
  sale: SaleCloseTiming
): number {
  return lot.extendedEndTime ?? scheduledLotCloseTime(lot, sale);
}

/**
 * The highest lot number of a staggered sale whose scheduled close has passed.
 * Only meaningful once the sale's end time has passed.
 *
 * @param sale - A sale with a gap
 * @param now - The reference time (ms)
 * @returns The lot number
 */
export function lastDueLotNumber(
  sale: SaleCloseTiming & { lotCloseGapSeconds: number },
  now: number
): number {
  return (
    Math.floor((now - sale.endTime) / (sale.lotCloseGapSeconds * 1000)) + 1
  );
}

/**
 * Rejects a gap an admin may not set.
 *
 * @param seconds - The gap
 * @throws ConvexError when it is not a whole number of seconds in range
 */
export function validateLotCloseGap(seconds: number): void {
  if (
    !Number.isInteger(seconds) ||
    seconds < 1 ||
    seconds > MAX_LOT_CLOSE_GAP_SECONDS
  ) {
    throw new ConvexError(
      `The closing gap must be a whole number of seconds from 1 to ${String(MAX_LOT_CLOSE_GAP_SECONDS)}.`
    );
  }
}

/**
 * When a sale's last lot is scheduled to close, counting every number it has
 * issued, so it still holds after that lot has settled or left the sale.
 *
 * @param ctx - Query context
 * @param sale - The sale
 * @returns The sale's end time when it has no gap
 */
export async function lastScheduledCloseTime(
  ctx: QueryCtx,
  sale: Doc<"auctions">
): Promise<number> {
  if (sale.lotCloseGapSeconds === undefined) return sale.endTime;
  const [counter, highest] = await Promise.all([
    getCounter(ctx, lotNumberCounterName(sale._id)),
    ctx.db
      .query("lots")
      .withIndex("by_auctionId_lotNumber", (q) => q.eq("auctionId", sale._id))
      .order("desc")
      .first(),
  ]);
  const lotNumber = Math.max(counter?.total ?? 1, highest?.lotNumber ?? 1);
  return scheduledLotCloseTime({ lotNumber }, sale);
}

/**
 * The latest soft-close end among a sale's visible open lots, however many it
 * has: the index is read from the furthest extension down.
 *
 * @param ctx - Query context
 * @param sale - The sale
 * @returns That end time, or 0 when none is extended
 */
async function latestExtendedEnd(
  ctx: QueryCtx,
  sale: Doc<"auctions">
): Promise<number> {
  const furthestFirst = ctx.db
    .query("lots")
    .withIndex(
      "by_status_and_auctionId_and_extendedEndTime_and_lotNumber",
      (q) => q.eq("status", "assigned").eq("auctionId", sale._id)
    )
    .order("desc");
  for await (const lot of furthestFirst) {
    if (lot.hiddenByFlags !== true) return lot.extendedEndTime ?? 0;
  }
  return 0;
}

/**
 * The scheduled close of the highest-numbered visible open lot with no
 * extension.
 *
 * @param ctx - Query context
 * @param sale - A sale with a gap
 * @returns That close time, or 0 when there is no such lot
 */
async function latestUnextendedClose(
  ctx: QueryCtx,
  sale: Doc<"auctions">
): Promise<number> {
  const highestFirst = ctx.db
    .query("lots")
    .withIndex(
      "by_status_and_auctionId_and_extendedEndTime_and_lotNumber",
      (q) =>
        q
          .eq("status", "assigned")
          .eq("auctionId", sale._id)
          .eq("extendedEndTime", undefined)
    )
    .order("desc");
  for await (const lot of highestFirst) {
    if (lot.hiddenByFlags !== true) return scheduledLotCloseTime(lot, sale);
  }
  return 0;
}

/**
 * When the last of a sale's open lots closes, extensions included: the sale's
 * end time when no open lot closes later.
 *
 * @param ctx - Query context
 * @param sale - The sale
 * @returns The time in ms
 */
export async function latestOpenCloseTime(
  ctx: QueryCtx,
  sale: Doc<"auctions">
): Promise<number> {
  const [extended, scheduled] = await Promise.all([
    latestExtendedEnd(ctx, sale),
    sale.lotCloseGapSeconds === undefined
      ? 0
      : latestUnextendedClose(ctx, sale),
  ]);
  return Math.max(sale.endTime, extended, scheduled);
}

/**
 * Published sales past their end time that a gap still keeps open.
 *
 * @param ctx - Query context
 * @param now - The reference time (ms)
 * @returns Each sale with the close of its last open lot
 */
export async function listStaggeredSalesPastEnd(
  ctx: QueryCtx,
  now: number
): Promise<{ sale: Doc<"auctions">; closesAt: number }[]> {
  const ended = await ctx.db
    .query("auctions")
    .withIndex("by_status_endTime", (q) =>
      q
        .eq("status", "published")
        .gt("endTime", now - STAGGER_LOOKBACK_MS)
        .lte("endTime", now)
    )
    .collect();
  const open = await Promise.all(
    ended
      .filter((sale) => sale.lotCloseGapSeconds !== undefined)
      .map(async (sale) => ({
        sale,
        closesAt: await latestOpenCloseTime(ctx, sale),
      }))
  );
  return open.filter((entry) => entry.closesAt > now);
}
