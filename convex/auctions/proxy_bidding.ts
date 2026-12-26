// app/convex/auctions/proxy_bidding.ts
import { ConvexError, v } from "convex/values";

import { query } from "../_generated/server";
import { getAuthUser } from "../lib/auth";
import { canUserBid } from "../lib/bidGuard";
import { insertBid } from "../lib/bidderNumbers";
import { adjustBidCount } from "../lib/lotCounters";
import { currentSaleLeadingBid } from "../lib/saleLeader";
import { lotCloseTime } from "../lib/lotClose";
import { reconcileBrowseProjection } from "../browseProjection";
import {
  AUTO_BID_TIMESTAMP_OFFSET,
  SOFT_CLOSE_THRESHOLD_MS,
} from "../constants";
import type { QueryCtx, MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { canViewLot } from "../lib/lotVisibility";
import {
  getMinIncrement,
  incrementAt,
  type IncrementTable,
} from "../lib/increment";

export { getMinIncrement };

/**
 * Inserts a valid bid and bumps the lot's `bids:<lotId>` counter in the same
 * transaction (the counter feeds engagement scoring).
 *
 * @param ctx - Mutation context
 * @param bid - The bid to insert
 * @param bid.lotId - The lot being bid on
 * @param bid.bidderId - The bidder's user id
 * @param bid.amount - The bid amount
 * @param bid.timestamp - The bid timestamp
 * @param bid.saleAssignedAt - The lot's current assignment, when known.
 * @param bid.winsTie - Set on an automatic bid that ties the bid before it.
 */
async function insertValidBid(
  ctx: MutationCtx,
  bid: {
    lotId: Id<"lots">;
    bidderId: string;
    amount: number;
    timestamp: number;
    saleAssignedAt?: number;
    winsTie?: boolean;
  }
): Promise<void> {
  await insertBid(ctx, { ...bid, status: "valid" });
  await adjustBidCount(ctx, bid.lotId, 1);
}

/**
 * Result shape for the handleNewBid function.
 */
export interface HandleNewBidResult {
  success: boolean;
  bidAmount: number;
  isProxyBid: boolean;
  nextBidAmount: number | null;
  proxyBidActive: boolean;
  confirmedMaxBid?: number;
}

/**
 * Whether a standing proxy counts for the lot's current sale assignment (ADR
 * 0026). A row stamped with an assignment counts only for that assignment. A
 * row from before stamping counts for a stamped lot only if its owner wrote it
 * during that assignment, and for a legacy lot with no stamp it always counts.
 *
 * @param proxy - The proxy row.
 * @param proxy.saleAssignedAt - The assignment the row was given in, if stamped.
 * @param proxy.updatedAt - When the row was last written.
 * @param lot - The lot.
 * @param lot.saleAssignedAt - The lot's current assignment, if stamped.
 * @returns True when the proxy is standing for the lot's current assignment.
 */
export function isStandingForAssignment(
  proxy: { saleAssignedAt?: number; updatedAt: number },
  lot: { saleAssignedAt?: number }
): boolean {
  if (proxy.saleAssignedAt !== undefined) {
    return proxy.saleAssignedAt === lot.saleAssignedAt;
  }
  return (
    lot.saleAssignedAt === undefined || proxy.updatedAt >= lot.saleAssignedAt
  );
}

/**
 * Most rows from before stamping that one lot may carry. Ranking and assignment
 * read one more row than this, so an overflow is seen and refused rather than
 * silently truncated (ADR 0026).
 */
export const UNSTAMPED_PROXY_LIMIT = 100;

/**
 * Reads every proxy row on a lot that predates the assignment stamp, in one
 * bounded indexed read ordered by maximum bid. A larger set is refused, never
 * truncated, because a partial set could drop a valid instruction or delete the
 * wrong rows.
 *
 * @param ctx - The mutation context.
 * @param lotId - The lot.
 * @returns The unstamped rows, highest maximum first.
 */
export async function readUnstampedProxyRows(
  ctx: MutationCtx,
  lotId: Id<"lots">
): Promise<Doc<"proxy_bids">[]> {
  const rows = await ctx.db
    .query("proxy_bids")
    .withIndex("by_lotId_and_saleAssignedAt_and_maxBid", (q) =>
      q.eq("lotId", lotId).eq("saleAssignedAt", undefined)
    )
    .order("desc")
    .take(UNSTAMPED_PROXY_LIMIT + 1);
  if (rows.length > UNSTAMPED_PROXY_LIMIT) {
    throw new ConvexError(
      `This lot has more than ${String(UNSTAMPED_PROXY_LIMIT)} proxy instructions from before sale tagging. They cannot be ranked or cleared safely. An admin must review the lot.`
    );
  }
  return rows;
}

/**
 * Deletes the lot's pre-stamp proxy rows that do not stand for the assignment
 * the lot is receiving. Runs inside the assignment mutation. The read is bounded
 * and fails closed, so a partial set is never deleted.
 *
 * @param ctx - The mutation context.
 * @param lotId - The lot being assigned.
 * @param assignedAt - The assignment stamp the lot is about to receive.
 */
export async function clearObsoleteUnstampedProxies(
  ctx: MutationCtx,
  lotId: Id<"lots">,
  assignedAt: number
): Promise<void> {
  const rows = await readUnstampedProxyRows(ctx, lotId);
  for (const row of rows) {
    if (!isStandingForAssignment(row, { saleAssignedAt: assignedAt })) {
      await ctx.db.delete("proxy_bids", row._id);
    }
  }
}

/**
 * Handler for getting the current user's proxy bid on the lot's current sale
 * assignment. An instruction from an earlier assignment is not standing any
 * more, so it reads as no proxy.
 * @param ctx - The query context.
 * @param args - The arguments for the query.
 * @param args.lotId - The ID of the lot.
 * @returns The proxy bid document if found, otherwise null.
 */
export const getMyProxyBidHandler = async (
  ctx: QueryCtx,
  args: { lotId: Id<"lots"> }
): Promise<Doc<"proxy_bids"> | null> => {
  const authUser = await getAuthUser(ctx);
  if (!authUser) return null;
  const userId = authUser.userId ?? authUser._id;

  const proxy = await ctx.db
    .query("proxy_bids")
    .withIndex("by_bidder_lot", (q) =>
      q.eq("bidderId", userId).eq("lotId", args.lotId)
    )
    .unique();
  if (!proxy) return null;
  const lot = await ctx.db.get("lots", args.lotId);
  if (!lot || !(await canViewLot(ctx, lot))) return null;
  return isStandingForAssignment(proxy, lot) ? proxy : null;
};

/**
 * Gets the current proxy bid for the authenticated user on a lot.
 */
export const getMyProxyBid = query({
  args: { lotId: v.id("lots") },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("proxy_bids"),
      _creationTime: v.number(),
      lotId: v.id("lots"),
      bidderId: v.string(),
      maxBid: v.number(),
      updatedAt: v.number(),
      saleAssignedAt: v.optional(v.number()),
    })
  ),
  handler: getMyProxyBidHandler,
});

/**
 * Gets the most recent valid bid for a lot by timestamp.
 * In a valid bidding sequence, the most recent bid is also the highest bid.
 *
 * @param ctx - Query or Mutation context
 * @param lotId - ID of the lot
 * @returns The most recent bid document or null if no bids
 */
export async function getMostRecentBid(
  ctx: QueryCtx | MutationCtx,
  lotId: Id<"lots">
): Promise<Doc<"bids"> | null> {
  return await ctx.db
    .query("bids")
    .withIndex("by_lot", (q) => q.eq("lotId", lotId))
    .order("desc")
    .filter((q) => q.neq(q.field("status"), "voided"))
    .first();
}

/**
 * Gets the current highest bid amount for a lot.
 * This is either the amount of the most recent valid bid or the lot's current price.
 *
 * @param ctx - Query or Mutation context
 * @param lotId - ID of the lot
 * @returns The highest bid amount
 */
export async function getCurrentHighestBidAmount(
  ctx: QueryCtx | MutationCtx,
  lotId: Id<"lots">
): Promise<number> {
  const lot = await ctx.db.get("lots", lotId);
  if (!lot) {
    throw new Error(`Lot ${lotId} not found`);
  }

  const mostRecentBid = await getMostRecentBid(ctx, lotId);
  if (mostRecentBid) {
    return mostRecentBid.amount;
  }
  return lot.currentPrice;
}

/**
 * Validates a potential bid against lot rules.
 * @param lot - The lot document.
 * @param mostRecentBid - The leading bid of the current sale before this mutation writes.
 * @param bidAmount - The amount of the bid.
 * @param maxBid - Optional maximum bid for proxy bidding.
 * @param table - The increment table of the lot's sale, if it has one.
 */
async function validateBid(
  lot: Doc<"lots">,
  mostRecentBid: Doc<"bids"> | null,
  bidAmount: number,
  maxBid?: number,
  table?: IncrementTable
) {
  const minIncrement = incrementAt(lot.currentPrice, lot, table);

  // 1. Basic Price Validation
  if (!mostRecentBid) {
    if (bidAmount < lot.currentPrice) {
      throw new ConvexError(
        `First bid must be at least R${lot.currentPrice.toString()}`
      );
    }
  } else {
    if (bidAmount < lot.currentPrice + minIncrement) {
      throw new ConvexError(
        `Bid amount must be at least R${(lot.currentPrice + minIncrement).toString()}`
      );
    }
  }

  // 2. Proxy Validation
  if (maxBid !== undefined && maxBid < bidAmount) {
    throw new ConvexError(
      "Proxy maximum bid must be at least the current bid amount."
    );
  }
}

/**
 * Creates or replaces a user's proxy bid on a lot, stamped with the lot's
 * current sale assignment, so the owner has one instruction per lot.
 *
 * A row from the same assignment is patched in place, keeping its place in the
 * tie-break. A row from any other assignment (an earlier sale, or a pre-stamp
 * row) is deleted and inserted instead. Patching it would keep its old
 * `_creationTime`, which ranks a re-arm by an earlier sale's order (ADR 0026).
 * @param ctx - The mutation context.
 * @param lotId - The ID of the lot.
 * @param bidderId - The ID of the bidder.
 * @param maxBid - The maximum bid amount.
 * @param saleAssignedAt - The lot's current assignment (undefined for legacy lots).
 */
async function upsertProxyBid(
  ctx: MutationCtx,
  lotId: Id<"lots">,
  bidderId: string,
  maxBid: number,
  saleAssignedAt: number | undefined
) {
  const existingProxy = await ctx.db
    .query("proxy_bids")
    .withIndex("by_bidder_lot", (q) =>
      q.eq("bidderId", bidderId).eq("lotId", lotId)
    )
    .unique();

  if (existingProxy && existingProxy.saleAssignedAt === saleAssignedAt) {
    await ctx.db.patch("proxy_bids", existingProxy._id, {
      maxBid,
      updatedAt: Date.now(),
    });
    return;
  }
  if (existingProxy) {
    await ctx.db.delete("proxy_bids", existingProxy._id);
  }
  await ctx.db.insert("proxy_bids", {
    lotId,
    bidderId,
    maxBid,
    updatedAt: Date.now(),
    saleAssignedAt,
  });
}

/**
 * Extends the lot's effective end time if within the soft-close threshold.
 * The extension is per-lot (`lots.extendedEndTime`) and may exceed the parent
 * auction's own window — that is the point of the anti-snipe soft close.
 *
 * @param ctx - The mutation context.
 * @param lot - The lot document.
 * @param now - The current timestamp.
 * @param sale - The current sale, already read in this mutation.
 */
async function extendLotIfNeeded(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  now: number,
  sale?: Doc<"auctions"> | null
) {
  // A lot without a parent auction is not live, so there is no window to extend.
  if (lot.auctionId === undefined) {
    return;
  }

  const auction =
    sale === undefined ? await ctx.db.get("auctions", lot.auctionId) : sale;
  if (!auction) {
    console.warn(`Lot ${lot._id} references missing auction ${lot.auctionId}`);
    return;
  }

  if (lotCloseTime(lot, auction) - now < SOFT_CLOSE_THRESHOLD_MS) {
    await ctx.db.patch("lots", lot._id, {
      extendedEndTime: now + SOFT_CLOSE_THRESHOLD_MS,
      isExtended: true,
    });
    await reconcileBrowseProjection(ctx, lot._id);
  }
}

/** Most proxy rows of the current assignment ranked for one bid. */
const PROXY_RANK_LIMIT = 10;

/**
 * The {@link PROXY_RANK_LIMIT} best proxy rows of one assignment: the highest
 * maximums, and the earliest rows among equal ones. Not sorted; the caller
 * merges and sorts with {@link compareProxies}.
 *
 * The index returns equal maximums newest first, so when the read is full its
 * lowest maximum may be cut off before the earliest row. That maximum is then
 * read again, oldest first (#580).
 *
 * @param ctx - The mutation context.
 * @param lotId - The ID of the lot.
 * @param assignedAt - The assignment stamp (undefined for legacy lots).
 * @returns The top rows, unsorted.
 */
async function readTopProxyRows(
  ctx: MutationCtx,
  lotId: Id<"lots">,
  assignedAt: number | undefined
): Promise<Doc<"proxy_bids">[]> {
  const rows = await ctx.db
    .query("proxy_bids")
    .withIndex("by_lotId_and_saleAssignedAt_and_maxBid", (q) =>
      q.eq("lotId", lotId).eq("saleAssignedAt", assignedAt)
    )
    .order("desc")
    .take(PROXY_RANK_LIMIT);
  if (rows.length === PROXY_RANK_LIMIT) {
    const lowest = rows[rows.length - 1].maxBid;
    const above = rows.filter((row) => row.maxBid > lowest);
    const earliest = await ctx.db
      .query("proxy_bids")
      .withIndex("by_lotId_and_saleAssignedAt_and_maxBid", (q) =>
        q
          .eq("lotId", lotId)
          .eq("saleAssignedAt", assignedAt)
          .eq("maxBid", lowest)
      )
      .take(PROXY_RANK_LIMIT - above.length);
    return [...above, ...earliest];
  }
  return rows;
}

/**
 * Orders proxies by maximum, highest first, then by creation, earliest first.
 *
 * @param a - A proxy row.
 * @param b - Another proxy row.
 * @returns Negative when `a` ranks first.
 */
function compareProxies(a: Doc<"proxy_bids">, b: Doc<"proxy_bids">): number {
  return b.maxBid - a.maxBid || a._creationTime - b._creationTime;
}

/**
 * Resolves all active proxy bids for a lot after a new bid is placed.
 *
 * An automatic bid goes right up to its owner's maximum, even when that is
 * short of a full step above the bid it answers. A maximum equal to the new bid
 * belongs to the earlier bidder, who is bid at the same amount and marked
 * `winsTie`. Manual bids still need a full step.
 *
 * Ranks at most {@link PROXY_RANK_LIMIT} proxies of the lot's current sale
 * assignment ({@link readTopProxyRows}). Standing instructions from an earlier
 * assignment are outside that range, so they never rank (ADR 0026). Only the
 * top two are needed to compute the winning automatic bid; the rest are spares
 * for owners who may no longer bid.
 *
 * @param ctx - The mutation context.
 * @param lot - The lot before its bid price was patched.
 * @param bidderId - The ID of the bidder.
 * @param bidAmount - The amount of the new bid.
 * @param table - The increment table of the lot's sale, if it has one.
 * @returns Result of the proxy bid resolution or null if no proxies are active.
 */
async function resolveProxyBids(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  bidderId: string,
  bidAmount: number,
  table?: IncrementTable
): Promise<HandleNewBidResult | null> {
  const lotId = lot._id;
  // The step depends on the price being beaten, so a proxy war that crosses
  // bands reads it again for each amount (ADR 0042).
  const stepAt = (price: number) => incrementAt(price, lot, table);
  const minIncrement = stepAt(bidAmount);

  // Rows stamped with this assignment come from the index. On a stamped lot, the
  // bounded pre-stamp read (up to UNSTAMPED_PROXY_LIMIT rows, failing closed
  // above it) is filtered as a whole before any candidate is chosen, so stale
  // rows cannot push a valid instruction out of the top set.
  const assignedAt = lot.saleAssignedAt;
  const assignmentRows = await readTopProxyRows(ctx, lotId, assignedAt);
  const unstampedRows =
    assignedAt === undefined ? [] : await readUnstampedProxyRows(ctx, lotId);
  const allProxyBids = [...assignmentRows, ...unstampedRows].filter((proxy) =>
    isStandingForAssignment(proxy, lot)
  );

  const sortedProxies = allProxyBids.sort(compareProxies);

  // A standing proxy only counts while its owner may still bid (documents
  // approved, deposit received when required). Others are switched off.
  const eligibleProxies: typeof sortedProxies = [];
  for (const proxy of sortedProxies) {
    if (
      proxy.bidderId === bidderId ||
      (await canUserBid(ctx, proxy.bidderId))
    ) {
      eligibleProxies.push(proxy);
    } else {
      await ctx.db.delete("proxy_bids", proxy._id);
    }
  }
  sortedProxies.splice(0, sortedProxies.length, ...eligibleProxies);

  if (sortedProxies.length === 0) return null;
  const highestProxy = sortedProxies[0];
  const secondHighestProxy = sortedProxies.length > 1 ? sortedProxies[1] : null;

  // Case A: Someone else has a proxy that reaches the current manual bid. An
  // equal maximum counts: it sorted first, so it is the earlier one.
  if (highestProxy.bidderId !== bidderId && highestProxy.maxBid >= bidAmount) {
    let targetAmount = bidAmount + minIncrement;
    if (secondHighestProxy) {
      const secondMaxPlusIncrement =
        secondHighestProxy.maxBid + stepAt(secondHighestProxy.maxBid);
      if (secondMaxPlusIncrement > targetAmount) {
        targetAmount = secondMaxPlusIncrement;
      }
    }

    // Never below `bidAmount`: the maximum reaches it.
    targetAmount = Math.min(targetAmount, highestProxy.maxBid);

    await insertValidBid(ctx, {
      lotId,
      bidderId: highestProxy.bidderId,
      amount: targetAmount,
      timestamp: Date.now() + AUTO_BID_TIMESTAMP_OFFSET,
      saleAssignedAt: lot.saleAssignedAt,
      ...(targetAmount === bidAmount ? { winsTie: true } : {}),
    });

    await ctx.db.patch("lots", lotId, {
      currentPrice: targetAmount,
      winnerId: highestProxy.bidderId,
    });

    return {
      success: true,
      bidAmount: targetAmount,
      isProxyBid: true,
      nextBidAmount: null,
      proxyBidActive: false,
    };
  }

  // Case B: The current manual bidder is the highest proxy
  if (
    highestProxy.bidderId === bidderId &&
    secondHighestProxy !== null &&
    secondHighestProxy.maxBid >= bidAmount
  ) {
    const secondMaxPlusIncrement =
      secondHighestProxy.maxBid + stepAt(secondHighestProxy.maxBid);
    const targetAmount = Math.min(highestProxy.maxBid, secondMaxPlusIncrement);

    if (targetAmount > bidAmount) {
      await insertValidBid(ctx, {
        lotId,
        bidderId: highestProxy.bidderId,
        amount: targetAmount,
        timestamp: Date.now() + AUTO_BID_TIMESTAMP_OFFSET,
        saleAssignedAt: lot.saleAssignedAt,
      });

      await ctx.db.patch("lots", lotId, {
        currentPrice: targetAmount,
        winnerId: highestProxy.bidderId,
      });

      let nextBidAmountResult: number | null = null;
      if (highestProxy.maxBid > targetAmount) {
        nextBidAmountResult = targetAmount + stepAt(targetAmount);
      }

      return {
        success: true,
        bidAmount: targetAmount,
        isProxyBid: true,
        nextBidAmount: nextBidAmountResult,
        proxyBidActive: highestProxy.maxBid > targetAmount,
        confirmedMaxBid: highestProxy.maxBid,
      };
    }
  }

  return null;
}

/**
 * Handles the logic for when a new bid is placed, including proxy bidding.
 *
 * @param ctx - Mutation context
 * @param lotId - ID of the lot
 * @param bidderId - ID of the bidder (userId)
 * @param bidAmount - Amount of the new bid
 * @param maxBid - Optional max bid for proxy bidding
 * @param state - Documents read in the same mutation before any bid writes.
 * @param state.lot - The lot being bid on.
 * @param state.sale - Its current sale.
 * @param state.previousLeader - The leading bid of the current sale before the write.
 * @returns Information about the bid result
 */
export async function handleNewBid(
  ctx: MutationCtx,
  lotId: Id<"lots">,
  bidderId: string,
  bidAmount: number,
  maxBid?: number,
  state?: {
    lot: Doc<"lots">;
    sale: Doc<"auctions"> | null;
    previousLeader: Doc<"bids"> | null;
  }
): Promise<HandleNewBidResult> {
  const lot = state?.lot ?? (await ctx.db.get("lots", lotId));
  if (!lot) throw new Error("Lot not found");

  // 1. Validation. The table is the one of the sale the lot is in now.
  const sale = state
    ? state.sale
    : lot.auctionId
      ? await ctx.db.get("auctions", lot.auctionId)
      : null;
  const table = sale?.incrementTable;
  const previousLeader = state
    ? state.previousLeader
    : ((await currentSaleLeadingBid(ctx, lot)) ?? null);
  await validateBid(lot, previousLeader, bidAmount, maxBid, table);

  // 2. Proxy Bid Update
  if (maxBid !== undefined) {
    await upsertProxyBid(ctx, lotId, bidderId, maxBid, lot.saleAssignedAt);
  }

  // 3. Manual Bid Placement
  const now = Date.now();
  await insertValidBid(ctx, {
    lotId,
    bidderId,
    amount: bidAmount,
    timestamp: now,
    saleAssignedAt: lot.saleAssignedAt,
  });

  // 4. Update Lot Price and handle Soft Close
  await ctx.db.patch("lots", lotId, {
    currentPrice: bidAmount,
    winnerId: bidderId,
  });
  await extendLotIfNeeded(ctx, lot, now, sale);

  // 5. Proxy Resolution
  const proxyResult = await resolveProxyBids(
    ctx,
    lot,
    bidderId,
    bidAmount,
    table
  );
  if (proxyResult) return proxyResult;

  let finalNextBid: number | null = null;
  if (maxBid !== undefined && maxBid > bidAmount) {
    finalNextBid = bidAmount + incrementAt(bidAmount, lot, table);
  }

  return {
    success: true,
    bidAmount: bidAmount,
    isProxyBid: false,
    nextBidAmount: finalNextBid,
    proxyBidActive: maxBid !== undefined && maxBid > bidAmount,
    confirmedMaxBid: maxBid,
  };
}

/**
 * Gets the current proxy bid for a user on a lot.
 * @param ctx - The query context.
 * @param lotId - The ID of the lot.
 * @param userId - The ID of the user.
 * @returns The user's proxy bid if found.
 */
export async function getProxyBid(
  ctx: QueryCtx,
  lotId: Id<"lots">,
  userId: string
): Promise<Doc<"proxy_bids"> | null> {
  return await ctx.db
    .query("proxy_bids")
    .withIndex("by_bidder_lot", (q) =>
      q.eq("bidderId", userId).eq("lotId", lotId)
    )
    .unique();
}
