import { internal } from "../../_generated/api";
import { updateCounter } from "../../admin_utils";
import { createLotPayment } from "../../lib/lotPayments";
import {
  deleteAuctionEngagementScores,
  syncAuctionLotCount,
} from "../../lib/lotCounters";
import {
  SETTLEMENT_BATCH_SIZE,
  SETTLEMENT_MAX_ATTEMPTS,
} from "../../constants";
import { lastDueLotNumber, lotCloseTime } from "../../lib/lotClose";
import type { Doc, Id } from "../../_generated/dataModel";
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
 * Shared by the expiry cron (`settleDueLotHandler`) and manual container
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
 * no lots still awaiting settlement (`assigned`). Containers with a lot that
 * closes after the auction window (staggered, or soft-close extended) are left
 * open until that lot settles.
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
 * Reads up to `limit` of one sale's due lots by index, at most two ranges.
 *
 * @param ctx - The query or mutation context.
 * @param auction - A published sale.
 * @param now - The time a lot must have closed by.
 * @param limit - The most lots to return.
 * @returns The due lots.
 */
async function findDueLotsInSale(
  ctx: QueryCtx | MutationCtx,
  auction: Doc<"auctions">,
  now: number,
  limit: number
): Promise<Doc<"lots">[]> {
  const gap = auction.lotCloseGapSeconds;
  const ended = auction.endTime <= now;
  const timed = await ctx.db
    .query("lots")
    .withIndex(
      "by_status_and_auctionId_and_extendedEndTime_and_lotNumber",
      (q) => {
        const inSale = q.eq("status", "assigned").eq("auctionId", auction._id);
        // A lot with no extension sorts before every number. Without a gap it
        // is due once the sale itself has ended, so it joins this range. An
        // extension can also pass while its sale is still open (the sale close
        // was moved later).
        return ended && gap === undefined
          ? inSale.lte("extendedEndTime", now)
          : inSale.gte("extendedEndTime", 0).lte("extendedEndTime", now);
      }
    )
    .take(limit);
  if (!ended || gap === undefined || timed.length === limit) return timed;

  // Unextended lots of a staggered sale: due up to the number now closed.
  const numbered = await ctx.db
    .query("lots")
    .withIndex(
      "by_status_and_auctionId_and_extendedEndTime_and_lotNumber",
      (q) =>
        q
          .eq("status", "assigned")
          .eq("auctionId", auction._id)
          .eq("extendedEndTime", undefined)
          .lte(
            "lotNumber",
            lastDueLotNumber({ ...auction, lotCloseGapSeconds: gap }, now)
          )
    )
    .take(limit - timed.length);
  return [...timed, ...numbered];
}

/**
 * Reads up to `limit` assigned lots that are due: their sale is `published` and
 * their close time ({@link lotCloseTime}) is at or before `now`. Lots that are
 * not due are never read, so they cannot fill a batch.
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
    due.push(
      ...(await findDueLotsInSale(ctx, auction, now, limit - due.length))
    );
  }
  return due;
}

/**
 * Whether the expiry run would settle a lot at `now`: the same rule
 * {@link findDueLots} reads by index.
 *
 * @param lot - The lot.
 * @param sale - The lot's sale.
 * @param now - The time the lot must have closed by.
 * @returns True when the lot is due.
 */
export function isLotDue(
  lot: Doc<"lots">,
  sale: Doc<"auctions">,
  now: number
): boolean {
  return (
    lot.status === "assigned" &&
    sale.status === "published" &&
    lotCloseTime(lot, sale) <= now
  );
}

/**
 * Settles one due lot. The expiry run calls this as a nested mutation, so a
 * throw undoes this lot's writes and leaves the other lots' settled.
 *
 * @param ctx - The mutation context.
 * @param args - The lot and the run's settlement time.
 * @param args.lotId - The lot to settle.
 * @param args.now - The settlement timestamp to record.
 * @returns False when the lot is gone or no longer `assigned`.
 */
export async function settleDueLotHandler(
  ctx: MutationCtx,
  { lotId, now }: { lotId: Id<"lots">; now: number }
): Promise<boolean> {
  const lot = await ctx.db.get("lots", lotId);
  if (lot?.status !== "assigned") return false;
  await settleLot(ctx, lot, now);
  return true;
}

/**
 * Internal mutation to settle assigned lots whose effective end time has passed.
 * A lot is settled only while its parent auction is `published` and once its
 * close time ({@link lotCloseTime}) has passed. Transitions status to 'sold' if
 * the reserve is met, or 'unsold' otherwise. Unsold lots clear their
 * `auctionId` so admins can filter `status === "unsold"` and re-approve/reassign.
 * Containers past their window with no remaining assigned lots are closed.
 *
 * Each lot settles in its own nested mutation. A lot that throws keeps none of
 * its writes, stays `assigned` in its sale (so the sale stays open and the
 * admin overdue warning counts it) and is tried again on the next run. Its
 * error is recorded in `settlementFailures`, and rows for lots no longer
 * `assigned` are removed.
 *
 * A run settles up to SETTLEMENT_BATCH_SIZE lots. Failed lots do not count
 * towards that, so due lots behind them are still reached, but a run never
 * attempts more than SETTLEMENT_MAX_ATTEMPTS. If due lots remain and at least
 * one settled, the run continues immediately through the gated cron wrapper, so
 * switching the job off also stops the backlog. A manual run continues ungated
 * and finishes while the job is off. With nothing settled it waits for the next
 * scheduled run, so failing lots cannot cause a reschedule loop.
 *
 * @param ctx - The mutation context.
 * @param options - How the run was started.
 * @param options.manual - True when an operator ran the mutation directly.
 * @returns How many lots settled and failed, whether more are due, and the
 *   first failure's message
 */
export const settleExpiredLotsHandler = async (
  ctx: MutationCtx,
  { manual = false }: { manual?: boolean } = {}
): Promise<{
  settled: number;
  failed: number;
  hasMore: boolean;
  firstError?: string;
}> => {
  const now = Date.now();
  const published = await ctx.db
    .query("auctions")
    .withIndex("by_status_endTime", (q) => q.eq("status", "published"))
    .collect();
  const due = await findDueLots(
    ctx,
    published,
    now,
    SETTLEMENT_MAX_ATTEMPTS + 1
  );

  let attempted = 0;
  let settled = 0;
  let failed = 0;
  let firstError: string | undefined;
  const failures: { lotId: Id<"lots">; error: string }[] = [];
  for (const lot of due.slice(0, SETTLEMENT_MAX_ATTEMPTS)) {
    if (settled === SETTLEMENT_BATCH_SIZE) break;
    attempted++;
    try {
      const done = await ctx.runMutation(
        internal.auctions.internal.settleDueLot,
        { lotId: lot._id, now }
      );
      if (done) settled++;
    } catch (error) {
      failed++;
      const message = error instanceof Error ? error.message : String(error);
      firstError ??= message;
      failures.push({ lotId: lot._id, error: message });
      console.error(`Could not settle lot ${lot._id}: ${message}`);
    }
  }
  const hasMore = due.length > attempted;

  await closeCompletedAuctions(ctx, now);

  // Nested and caught: a record that cannot be written must not undo the run.
  try {
    await ctx.runMutation(internal.auctions.internal.syncSettlementFailures, {
      failures,
      now,
    });
  } catch (error) {
    console.error("Could not record settlement failures", error);
  }

  if (hasMore && settled > 0) {
    await ctx.scheduler.runAfter(
      0,
      manual
        ? internal.auctions.settleExpiredLots
        : internal.cronJobs.settleExpiredAuctions,
      {}
    );
  }

  return {
    settled,
    failed,
    hasMore,
    ...(firstError !== undefined && { firstError }),
  };
};
