import { ConvexError } from "convex/values";

import { internal } from "../../_generated/api";
import { updateCounter, logAudit } from "../../admin_utils";
import { notifyBestEffort, saleScope } from "../../lib/notify";
import { createLotPayment } from "../../lib/lotPayments";
import { syncAuctionLotCount } from "../../lib/lotCounters";
import { lotCloseTime } from "../../lib/lotClose";
import { reconcileBrowseProjection } from "../../browseProjection";
import {
  CONSIDERATION_WINDOW_MS,
  SETTLEMENT_BATCH_SIZE,
} from "../../constants";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { calculateAndRecordFees } from "./fees";
import {
  logAuctionSettlementActivity,
  notifySale,
  outcomeKey,
  scheduleLotOutcome,
} from "./outcomeNotices";
import { rankForSettlement } from "./ranking";

/**
 * Move a just-closed lot whose top bid missed the reserve to
 * `under_consideration`: the seller has {@link CONSIDERATION_WINDOW_MS} to
 * accept that bid. The lot keeps its sale and lot number (it stays on the
 * event page), the top bidder is recorded as `winnerId` (the leader), no fees
 * are charged and nothing counts as sold yet. Notifies the seller and the top
 * bidder.
 *
 * Callers must have verified the lot is `assigned` and the bid is below the
 * reserve; the `active` counter is released here exactly like any settlement.
 *
 * @param ctx - The mutation context.
 * @param lot - The lot being closed (pre-patch snapshot).
 * @param winningBid - The highest valid bid.
 * @param now - When settlement runs (the window starts at the lot's close,
 *   or now if that is later).
 */
export async function enterConsideration(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  winningBid: Doc<"bids">,
  now: number
): Promise<void> {
  // "48 hours from close": count from when bidding on the lot ended, not from
  // when settlement ran.
  // An admin early close ends it now, so the window starts now.
  const auction = lot.auctionId
    ? await ctx.db.get("auctions", lot.auctionId)
    : null;
  const closesAt = auction ? lotCloseTime(lot, auction) : lot.extendedEndTime;
  const closedAt = closesAt === undefined ? now : Math.min(closesAt, now);
  const deadline = closedAt + CONSIDERATION_WINDOW_MS;
  await ctx.db.patch("lots", lot._id, {
    status: "under_consideration",
    winnerId: winningBid.bidderId,
    currentPrice: winningBid.amount,
    settledAt: now,
    considerationDeadline: deadline,
  });
  // Still visible in its sale, so the sale's lot count does not move; the call
  // keeps the counter honest should the visible set ever change.
  await syncAuctionLotCount(ctx, lot, {
    status: "under_consideration",
    auctionId: lot.auctionId,
    hiddenByFlags: lot.hiddenByFlags,
  });
  await updateCounter(ctx, "lots", "active", -1);

  const target = { type: "lot" as const, lotId: lot._id };
  const snapshot = {
    lotTitle: lot.title,
    lotNumber: lot.lotNumber,
    amount: winningBid.amount,
  };
  await notifyBestEffort(ctx, {
    recipientId: lot.sellerId,
    kind: "reserveDecisionNeeded",
    // The seller's copy says when the decision is due (N-9).
    snapshot: { ...snapshot, decideBy: deadline },
    target,
    eventKey: `decide:${lot._id}:${saleScope(lot.auctionId)}`,
  });
  await notifyBestEffort(ctx, {
    recipientId: winningBid.bidderId,
    kind: "bidWithSeller",
    target,
    snapshot,
    eventKey: `bid-with-seller:${lot._id}:${saleScope(lot.auctionId)}`,
  });
  console.warn(
    `Lot ${lot._id} (${lot.title}) is under consideration until ${new Date(deadline).toISOString()}`
  );
}

/** Who resolved an under-consideration lot, for the audit trail. */
export type ConsiderationActor =
  | { kind: "user"; userId: string; role: "seller" | "admin" }
  | { kind: "system" };

/** How an under-consideration lot ended. */
export type ConsiderationOutcome = "accepted" | "declined" | "expired";

/**
 * Resolve an `under_consideration` lot. Idempotent against races: it re-reads
 * the lot and does nothing unless it is still `under_consideration`, so a
 * double accept, an accept racing the expiry job, or a decline after expiry
 * can never settle fees twice or flip a settled lot.
 *
 * - `accepted`: the lot becomes `sold` to the current top valid bid at its
 *   amount; the sold counters move and fees are settled once via
 *   {@link calculateAndRecordFees}. An ambiguous legacy ranking queues the lot
 *   for admin review. With no valid bids left, the acceptance is rejected.
 * - `declined` / `expired`: the lot becomes `unsold` (winner cleared, back in
 *   the reassignment pool like any unsold lot).
 *
 * Notifies the top bidder and the seller, queues the remaining outcome notices,
 * and audits the outcome.
 *
 * @param ctx - The mutation context.
 * @param lotId - The lot to resolve.
 * @param outcome - How it ended.
 * @param actor - Who resolved it.
 * @param now - The resolution timestamp.
 * @param expectedAmount - For `accepted`: the top bid the seller saw. If the
 *   current top valid bid differs (e.g. an admin voided it meanwhile) nothing
 *   is changed and an error is thrown, so the seller never sells at a price
 *   they did not agree to.
 * @returns The resulting status, or null when the lot was no longer awaiting a decision.
 */
export async function resolveConsideration(
  ctx: MutationCtx,
  lotId: Id<"lots">,
  outcome: ConsiderationOutcome,
  actor: ConsiderationActor,
  now: number,
  expectedAmount?: number
): Promise<"sold" | "unsold" | "pending_review" | null> {
  const lot = await ctx.db.get("lots", lotId);
  if (lot?.status !== "under_consideration") return null;

  const ranking =
    outcome === "accepted" ? await rankForSettlement(ctx, lot, now) : undefined;
  if (ranking === null) {
    await reconcileBrowseProjection(ctx, lotId);
    return "pending_review";
  }
  const scope = ranking?.scope;
  const topBid = ranking?.winningBid;
  const bidderId = lot.winnerId ?? undefined;
  if (outcome === "accepted" && !topBid) {
    // Every bid was voided: there is nothing to accept. Fail loudly instead of
    // reporting a successful "unsold" to a seller who thinks they accepted.
    throw new ConvexError("There is no valid bid left to accept on this lot.");
  }
  if (
    outcome === "accepted" &&
    topBid &&
    expectedAmount !== undefined &&
    topBid.amount !== expectedAmount
  ) {
    throw new ConvexError(
      "The top bid has changed. Reload the lot and check the amount before accepting."
    );
  }

  let finalStatus: "sold" | "unsold";
  if (outcome === "accepted" && topBid) {
    finalStatus = "sold";
    await ctx.db.patch("lots", lot._id, {
      status: "sold",
      winnerId: topBid.bidderId,
      currentPrice: topBid.amount,
      settledAt: now,
      considerationDeadline: undefined,
    });
    await syncAuctionLotCount(ctx, lot, {
      status: "sold",
      auctionId: lot.auctionId,
      hiddenByFlags: lot.hiddenByFlags,
    });
    await updateCounter(ctx, "lots", "soldCount", 1);
    await updateCounter(ctx, "lots", "salesVolume", topBid.amount);
    await calculateAndRecordFees(ctx, lot, topBid.amount);
    // Also notifies the winner ("You won ... Pay R X by ...").
    await createLotPayment(ctx, lot, topBid.bidderId, topBid.amount, now);
    await logAuctionSettlementActivity(
      ctx,
      { ...lot, currentPrice: topBid.amount },
      "sold",
      topBid.bidderId
    );
  } else {
    finalStatus = "unsold";
    await ctx.db.patch("lots", lot._id, {
      status: "unsold",
      winnerId: undefined,
      settledAt: now,
      considerationDeadline: undefined,
      // Unsold lots return to the pool for admin reassignment.
      auctionId: undefined,
      lotNumber: undefined,
    });
    // `auctionId` is cleared, so the lot leaves its sale's visible count.
    await syncAuctionLotCount(ctx, lot, {
      status: "unsold",
      auctionId: undefined,
      hiddenByFlags: lot.hiddenByFlags,
    });
    await logAuctionSettlementActivity(ctx, lot, "unsold");
  }

  await reconcileBrowseProjection(ctx, lotId);

  const target = { type: "lot" as const, lotId: lot._id };
  if (finalStatus === "sold" && topBid) {
    await notifySale(ctx, lot, topBid.amount, topBid.bidderId, now, scope);
  } else {
    const reason =
      outcome === "expired"
        ? "the seller's 48 hours to decide passed"
        : "the top bid was not accepted";
    await notifyBestEffort(ctx, {
      recipientId: lot.sellerId,
      kind: "lotNotSold",
      target,
      snapshot: {
        lotTitle: lot.title,
        lotNumber: lot.lotNumber,
        reason: outcome === "expired" ? reason : undefined,
      },
      eventKey: outcomeKey(
        "not-sold",
        lot._id,
        lot.auctionId,
        lot.saleAssignedAt
      ),
    });
    await scheduleLotOutcome(ctx, lot, now, { status: "unsold", reason });
  }

  await logAudit(ctx, {
    action: `CONSIDERATION_${outcome.toUpperCase()}`,
    targetId: lot._id,
    targetType: "lot",
    system: actor.kind === "system",
    details: JSON.stringify({
      title: lot.title,
      outcome,
      finalStatus,
      actor: actor.kind === "user" ? actor.role : "system",
      actorId: actor.kind === "user" ? actor.userId : undefined,
      bidderId: topBid?.bidderId ?? bidderId,
      amount: topBid?.amount ?? lot.currentPrice,
    }),
  });

  return finalStatus;
}

/**
 * Expire `under_consideration` lots whose deadline passed (-> `unsold`).
 * Bounded to {@link SETTLEMENT_BATCH_SIZE} lots per run via the
 * `by_status_considerationDeadline` index and reschedules itself while more
 * overdue lots remain. Idempotent: each lot is re-checked inside
 * {@link resolveConsideration}, so a lot the seller just resolved is skipped.
 *
 * @param ctx - The mutation context.
 * @returns How many lots expired and whether more remain.
 */
export const expireConsiderationLotsHandler = async (ctx: MutationCtx) => {
  const now = Date.now();
  const overdue = await ctx.db
    .query("lots")
    .withIndex("by_status_considerationDeadline", (q) =>
      q.eq("status", "under_consideration").lte("considerationDeadline", now)
    )
    .take(SETTLEMENT_BATCH_SIZE + 1);

  const hasMore = overdue.length > SETTLEMENT_BATCH_SIZE;
  let expired = 0;
  for (const lot of overdue.slice(0, SETTLEMENT_BATCH_SIZE)) {
    const result = await resolveConsideration(
      ctx,
      lot._id,
      "expired",
      { kind: "system" },
      now
    );
    if (result !== null) expired++;
  }

  if (hasMore) {
    // Reschedule through the gated cron wrapper so switching the job off on
    // /admin/performance also stops a backlog chain that is already running.
    await ctx.scheduler.runAfter(
      0,
      internal.cronJobs.expireConsiderationLots,
      {}
    );
  }
  return { expired, hasMore };
};
