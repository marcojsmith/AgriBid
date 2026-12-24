/**
 * Shared by the accounting exports and the reconciliation check (ADR 0046):
 * the date range, page sizes and per-page lot and name lookups.
 */

import { ConvexError } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { DAY_MS, parseSastDateKey } from "./sastDay";
import { getSellerPayoutByLot } from "./sellerPayouts";
import { resolveDisplayNames } from "./userNames";
import { isDemoBidder } from "./wbtImport";

/**
 * Turns two South African calendar days, both included, into instants.
 *
 * @param from - First day, "YYYY-MM-DD"
 * @param to - Last day, "YYYY-MM-DD"
 * @returns `start` (included) and `end` (excluded) in epoch ms
 * @throws ConvexError when either is not a date or they are out of order
 */
export function accountingRange(
  from: string,
  to: string
): { start: number; end: number } {
  const start = parseSastDateKey(from);
  const last = parseSastDateKey(to);
  if (start === null || last === null) {
    throw new ConvexError("Choose valid dates.");
  }
  if (last < start) {
    throw new ConvexError("The last date can't be before the first.");
  }
  return { start, end: last + DAY_MS };
}

/**
 * A requested page size kept between 1 and `max`; `max` when none is given.
 *
 * @param requested - What the caller asked for
 * @param max - The most one page may hold
 * @returns The page size
 */
export function pageSizeWithin(
  requested: number | undefined,
  max: number
): number {
  if (requested === undefined || !Number.isFinite(requested)) return max;
  return Math.min(Math.max(Math.floor(requested), 1), max);
}

/**
 * Who bought a lot: the payment's buyer, or else the winner of a sold lot.
 * (Before a sale `winnerId` is only the leading bidder.)
 *
 * @param lot - The lot, or null when it was deleted
 * @param payment - Its payment, when there is one
 * @returns The buyer's user id, or ""
 */
export function saleBuyerId(
  lot: Doc<"lots"> | null,
  payment: Doc<"lotPayments"> | null
): string {
  const winner = lot?.status === "sold" ? lot.winnerId : undefined;
  return payment?.buyerId ?? winner ?? "";
}

/**
 * Whether a sale is a showcase demo sale: a demo bidder bought the lot.
 *
 * @param lot - The lot, or null when it was deleted
 * @param payment - Its payment, when there is one
 * @returns True for a demo sale
 */
export function isDemoSale(
  lot: Doc<"lots"> | null,
  payment: Doc<"lotPayments"> | null
): boolean {
  return isDemoBidder(saleBuyerId(lot, payment));
}

/** The lot columns of an export row. */
export interface LotRef {
  lot: Doc<"lots"> | null;
  /** "" when the row names no lot, "Unknown lot" when it was deleted. */
  title: string;
  /** The sale's title, or "". */
  sale: string;
}

/**
 * Lot, sale, payment, payout and name lookups that read each record at most
 * once per page.
 *
 * @param ctx - Query or mutation context
 * @returns The readers
 */
export function accountingReaders(ctx: QueryCtx) {
  const lots = new Map<Id<"lots">, Promise<LotRef>>();
  const sales = new Map<Id<"auctions">, Promise<string>>();
  const names = new Map<string, Promise<string>>();
  const payments = new Map<Id<"lots">, Promise<Doc<"lotPayments"> | null>>();
  const payouts = new Map<Id<"lots">, Promise<Doc<"sellerPayouts"> | null>>();

  const saleTitle = (auctionId: Id<"auctions">): Promise<string> => {
    let title = sales.get(auctionId);
    if (!title) {
      title = ctx.db
        .get("auctions", auctionId)
        .then((auction) => auction?.title ?? "");
      sales.set(auctionId, title);
    }
    return title;
  };

  const readLot = async (lotId: Id<"lots">): Promise<LotRef> => {
    const lot = await ctx.db.get("lots", lotId);
    return {
      lot,
      title: lot?.title ?? "Unknown lot",
      sale: lot?.auctionId ? await saleTitle(lot.auctionId) : "",
    };
  };

  return {
    lot(lotId: Id<"lots"> | undefined): Promise<LotRef> {
      if (lotId === undefined) {
        return Promise.resolve({ lot: null, title: "", sale: "" });
      }
      let ref = lots.get(lotId);
      if (!ref) {
        ref = readLot(lotId);
        lots.set(lotId, ref);
      }
      return ref;
    },
    payment(lotId: Id<"lots">): Promise<Doc<"lotPayments"> | null> {
      let payment = payments.get(lotId);
      if (!payment) {
        payment = ctx.db
          .query("lotPayments")
          .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
          .first();
        payments.set(lotId, payment);
      }
      return payment;
    },
    payout(lotId: Id<"lots">): Promise<Doc<"sellerPayouts"> | null> {
      let payout = payouts.get(lotId);
      if (!payout) {
        payout = getSellerPayoutByLot(ctx, lotId);
        payouts.set(lotId, payout);
      }
      return payout;
    },
    name(userId: string): Promise<string> {
      let name = names.get(userId);
      if (!name) {
        name = resolveDisplayNames(ctx, [userId]).then(
          (found) => found.get(userId) ?? ""
        );
        names.set(userId, name);
      }
      return name;
    },
  };
}
