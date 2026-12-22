import { internal } from "../../_generated/api";
import { updateCounter } from "../../admin_utils";
import { createLotPayment } from "../../lib/lotPayments";
import {
  deleteAuctionEngagementScores,
  syncAuctionLotCount,
} from "../../lib/lotCounters";
import { SETTLEMENT_BATCH_SIZE } from "../../constants";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { enterConsideration } from "./consideration";
import { calculateAndRecordFees } from "./fees";
import {
  logAuctionSettlementActivity,
  notifySale,
  scheduleLotOutcome,
} from "./outcomeNotices";
import { isReserveMet, rankForSettlement } from "./ranking";

/**
 * Settle a single assigned lot: determine the winning bid (if any), patch the
 * lot to `sold`/`unsold`/`under_consideration`, update counters, record fees
 * and log activity.
 *
 * - Reserve met: `sold`, fees charged.
 * - Bids but reserve not met: `under_consideration` (seller has 48 hours to
 *   accept the top bid; no fees until then).
 * - No bids: `unsold`.
 *
 * Unsold lots have their `auctionId` cleared so admins can filter
 * `status === "unsold"` and re-approve/reassign them.
 *
 * Shared by the expiry cron (`settleExpiredLotsHandler`) and manual container
 * closure (`closeAuctionContainerHandler`), so both paths settle identically.
 *
 * @param ctx - The mutation context.
 * @param lot - The assigned lot to settle.
 * @param now - The settlement timestamp to record.
 * @returns The resulting lot status.
 */
export async function settleLot(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  now: number
): Promise<"sold" | "unsold" | "under_consideration" | "pending_review"> {
  const ranking = await rankForSettlement(ctx, lot, now);
  if (!ranking) return "pending_review";
  const { scope, winningBid } = ranking;
  const hasBids = winningBid !== undefined;
  const reserveMet =
    hasBids && isReserveMet(winningBid.amount, lot.reservePrice);

  if (hasBids && !reserveMet) {
    await enterConsideration(ctx, lot, winningBid, now);
    return "under_consideration";
  }

  const finalStatus: "sold" | "unsold" = reserveMet ? "sold" : "unsold";

  const winnerId = finalStatus === "sold" ? winningBid?.bidderId : undefined;

  await ctx.db.patch("lots", lot._id, {
    status: finalStatus,
    winnerId,
    settledAt: now,
    // Unsold lots return to the pool for admin reassignment.
    ...(finalStatus === "unsold"
      ? { auctionId: undefined, lotNumber: undefined }
      : {}),
  });

  await syncAuctionLotCount(ctx, lot, {
    status: finalStatus,
    auctionId: finalStatus === "unsold" ? undefined : lot.auctionId,
    hiddenByFlags: lot.hiddenByFlags,
  });
  await updateCounter(ctx, "lots", "active", -1);

  if (finalStatus === "sold" && winningBid) {
    await updateCounter(ctx, "lots", "soldCount", 1);
    await updateCounter(ctx, "lots", "salesVolume", winningBid.amount);
    await calculateAndRecordFees(ctx, lot, winningBid.amount);
    // Also notifies the winner ("You won ... Pay R X by ...").
    await createLotPayment(
      ctx,
      lot,
      winningBid.bidderId,
      winningBid.amount,
      now
    );
    await notifySale(
      ctx,
      lot,
      winningBid.amount,
      winningBid.bidderId,
      now,
      scope
    );
  } else {
    await scheduleLotOutcome(ctx, lot, now, { status: "unsold" }, scope);
  }

  await logAuctionSettlementActivity(ctx, lot, finalStatus, winnerId);

  console.warn(
    `Lot ${lot._id} (${lot.title}) settled as ${finalStatus}${winnerId ? " (Winner: yes)" : ""}`
  );

  return finalStatus;
}

/**
 * Closes published auction containers whose window has elapsed and which have
 * no lots still awaiting settlement (`assigned`). Containers with a lot whose
 * anti-snipe `extendedEndTime` runs past the auction window are left open until
 * that lot settles.
 *
 * @param ctx - The mutation context.
 * @param now - The current timestamp.
 * @returns Promise<void>
 */
async function closeCompletedAuctions(
  ctx: MutationCtx,
  now: number
): Promise<void> {
  const published = await ctx.db
    .query("auctions")
    .withIndex("by_status", (q) => q.eq("status", "published"))
    .collect();

  for (const auction of published) {
    if (auction.endTime > now) continue;

    const remaining = await ctx.db
      .query("lots")
      .withIndex("by_status_auctionId", (q) =>
        q.eq("status", "assigned").eq("auctionId", auction._id)
      )
      .first();
    if (remaining) continue;

    await ctx.db.patch("auctions", auction._id, {
      status: "closed",
      updatedAt: now,
    });
    await deleteAuctionEngagementScores(ctx, auction._id);
  }
}

/**
 * Reads up to `limit` assigned lots that are due: their sale is `published` and
 * `extendedEndTime ?? auction.endTime <= now`. Lots that are not due are never
 * read, so they cannot fill a batch.
 *
 * @param ctx - The query or mutation context.
 * @param published - The published sales to look in, earliest-closing first.
 * @param now - The time a lot must have closed by.
 * @param limit - The most lots to return.
 * @returns The due lots, earliest-closing sales first.
 */
export async function findDueLots(
  ctx: QueryCtx | MutationCtx,
  published: Doc<"auctions">[],
  now: number,
  limit: number
): Promise<Doc<"lots">[]> {
  const due: Doc<"lots">[] = [];
  for (const auction of published) {
    if (due.length >= limit) break;
    const lots = await ctx.db
      .query("lots")
      .withIndex("by_status_and_auctionId_and_extendedEndTime", (q) => {
        const inSale = q.eq("status", "assigned").eq("auctionId", auction._id);
        // A lot with no extension sorts before every number, so it is only in
        // range once the sale itself has ended. An extension can also pass
        // while its sale is still open (the sale close was moved later).
        return auction.endTime <= now
          ? inSale.lte("extendedEndTime", now)
          : inSale.gte("extendedEndTime", 0).lte("extendedEndTime", now);
      })
      .take(limit - due.length);
    due.push(...lots);
  }
  return due;
}

/**
 * Internal mutation to settle assigned lots whose effective end time has passed.
 * A lot is settled only while its parent auction is `published` and once
 * `extendedEndTime ?? auction.endTime <= now`. Transitions status to 'sold' if
 * the reserve is met, or 'unsold' otherwise. Unsold lots clear their
 * `auctionId` so admins can filter `status === "unsold"` and re-approve/reassign.
 * Containers past their window with no remaining assigned lots are closed.
 *
 * Processes due lots in bounded batches of SETTLEMENT_BATCH_SIZE. Settling moves
 * a lot out of `assigned`, so each run shrinks the due set. If more due lots
 * remain, the run continues immediately through the gated cron wrapper, so
 * switching the job off also stops the backlog. A manual run continues ungated
 * and finishes while the job is off.
 *
 * @param ctx - The mutation context.
 * @param options - How the run was started.
 * @param options.manual - True when an operator ran the mutation directly.
 * @returns Promise<{ settled: number; hasMore: boolean }>
 */
export const settleExpiredLotsHandler = async (
  ctx: MutationCtx,
  { manual = false }: { manual?: boolean } = {}
) => {
  const now = Date.now();
  const published = await ctx.db
    .query("auctions")
    .withIndex("by_status_endTime", (q) => q.eq("status", "published"))
    .collect();
  const due = await findDueLots(ctx, published, now, SETTLEMENT_BATCH_SIZE + 1);
  const hasMore = due.length > SETTLEMENT_BATCH_SIZE;

  let settled = 0;
  for (const lot of due.slice(0, SETTLEMENT_BATCH_SIZE)) {
    await settleLot(ctx, lot, now);
    settled++;
  }

  await closeCompletedAuctions(ctx, now);

  if (hasMore) {
    await ctx.scheduler.runAfter(
      0,
      manual
        ? internal.auctions.settleExpiredLots
        : internal.cronJobs.settleExpiredAuctions,
      {}
    );
  }

  return { settled, hasMore };
};
