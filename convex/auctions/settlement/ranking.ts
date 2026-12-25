import { logAudit } from "../../admin_utils";
import { adjustLotStatusCounters } from "../../lots/mutations/helpers";
import { syncAuctionLotCount } from "../../lib/lotCounters";
import { outranksBid } from "../../lib/bidRank";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

const MAX_LEGACY_ASSIGNMENTS = 16;
const MAX_LEGACY_RANKING_BIDS = 200;
/** Bid index ordered by assignment, status, amount and time. */
export const assignedBidIndex =
  "by_lotId_and_saleAssignedAt_and_status_and_amount_and_timestamp";
/** Bid index ordered by assignment, then creation time. */
export const bidCreationIndex = "by_lotId_and_saleAssignedAt";

/** Thrown when a lot's bid history cannot be verified automatically. */
export class SettlementReviewRequired extends Error {}

/** Identifies the current bid assignment or the boundary for older bids. */
export interface SaleBidScope {
  assignedAt?: number;
  from?: number;
  afterCreationTime?: number;
}

function latestLegacyAudit(
  rows: Doc<"auditLogs">[]
): Doc<"auditLogs"> | undefined {
  if (rows.length > MAX_LEGACY_ASSIGNMENTS) {
    throw new SettlementReviewRequired(
      "This lot's earlier assignments need to be checked before settlement."
    );
  }
  return rows.length === 0
    ? undefined
    : rows.reduce((newest, row) =>
        row._creationTime > newest._creationTime ? row : newest
      );
}

/**
 * Resolves the lot's assignment. For legacy lots, the assignment audit keeps
 * the boundary even after `settledAt` is overwritten on entry to consideration.
 * @param ctx - Mutation context.
 * @param lot - The lot before settlement.
 * @returns The current assignment or the legacy bid window.
 */
export async function saleBidScope(
  ctx: MutationCtx,
  lot: Doc<"lots">
): Promise<SaleBidScope> {
  if (lot.saleAssignedAt !== undefined)
    return { assignedAt: lot.saleAssignedAt };
  const previousClose = lot.status === "assigned" ? lot.settledAt : undefined;
  if (lot.auctionId === undefined) {
    if (previousClose !== undefined || lot.status === "under_consideration") {
      throw new SettlementReviewRequired(
        "The legacy assignment could not be verified."
      );
    }
    return {};
  }

  // Assignment logs use JSON in this key order. The prefix tolerates draft
  // renumbering and limits the index read to this lot in this sale.
  const prefix = `{"lotId":${JSON.stringify(lot._id)},"lotNumber":`;
  const assignments = await ctx.db
    .query("auditLogs")
    .withIndex("by_action_and_targetId_and_details", (q) =>
      q
        .eq("action", "ADD_SALE_LOT")
        .eq("targetId", lot.auctionId)
        .gte("details", prefix)
        .lt("details", `${prefix}\uffff`)
    )
    .take(MAX_LEGACY_ASSIGNMENTS + 1);
  const latest = latestLegacyAudit(assignments);
  if (
    latest &&
    (previousClose === undefined || latest._creationTime >= previousClose)
  ) {
    return { afterCreationTime: latest._creationTime };
  }
  // Imported lots can lack assignment audits. A previous seller decision is
  // still evidence that bids before it belong to an earlier sale.
  const [sale, formerDecisions] = await Promise.all([
    ctx.db.get("auctions", lot.auctionId),
    Promise.all(
      ["CONSIDERATION_DECLINED", "CONSIDERATION_EXPIRED"].map((action) =>
        ctx.db
          .query("auditLogs")
          .withIndex("by_action_and_targetId_and_details", (q) =>
            q.eq("action", action).eq("targetId", lot._id)
          )
          .take(MAX_LEGACY_ASSIGNMENTS + 1)
      )
    ),
  ]);
  const earlier = latestLegacyAudit(formerDecisions.flat());
  if (
    earlier &&
    (previousClose === undefined || earlier._creationTime >= previousClose)
  ) {
    return { afterCreationTime: earlier._creationTime };
  }
  if (previousClose !== undefined) {
    throw new SettlementReviewRequired(
      "The legacy relist has no verified assignment boundary."
    );
  }
  if (
    sale?._creationTime !== undefined &&
    (await ctx.db
      .query("bids")
      .withIndex(bidCreationIndex, (q) =>
        q
          .eq("lotId", lot._id)
          .eq("saleAssignedAt", undefined)
          .lt("_creationTime", sale._creationTime)
      )
      .first())
  ) {
    throw new SettlementReviewRequired(
      "The legacy bid history predates this sale without a verified assignment."
    );
  }
  return { from: sale?.startTime };
}

/**
 * The top-ranked bid of one assignment (or of the unmarked bids), by index.
 *
 * @param ctx - Query or mutation context.
 * @param lotId - The lot.
 * @param assignedAt - The assignment's stamp, or undefined for unmarked bids.
 * @param status - Bid status to read.
 * @returns The leading bid, or undefined when there is none.
 */
export async function findIndexedWinningBid(
  ctx: QueryCtx,
  lotId: Id<"lots">,
  assignedAt: number | undefined,
  status: "valid" | undefined
): Promise<Doc<"bids"> | undefined> {
  const top = await ctx.db
    .query("bids")
    .withIndex(assignedBidIndex, (q) =>
      q.eq("lotId", lotId).eq("saleAssignedAt", assignedAt).eq("status", status)
    )
    .order("desc")
    .first();
  // An automatic tie reply is written after the bid it ties, so it is the
  // latest at the top amount. Without one, the earliest bid wins.
  if (!top || top.winsTie) return top ?? undefined;
  return (
    (await ctx.db
      .query("bids")
      .withIndex(assignedBidIndex, (q) =>
        q
          .eq("lotId", lotId)
          .eq("saleAssignedAt", assignedAt)
          .eq("status", status)
          .eq("amount", top.amount)
      )
      .first()) ?? undefined
  );
}

/**
 * Finds the highest valid bid in the assignment, breaking ties as
 * {@link outranksBid} does.
 *
 * @param ctx - The mutation context.
 * @param lotId - The lot to find the winning bid for.
 * @param scope - The exact assignment or a legacy time window.
 * @returns The highest valid bid document, or undefined if none.
 */
export async function findWinningBid(
  ctx: MutationCtx,
  lotId: Id<"lots">,
  scope: SaleBidScope = {}
): Promise<Doc<"bids"> | undefined> {
  if (scope.assignedAt !== undefined) {
    return await findIndexedWinningBid(ctx, lotId, scope.assignedAt, "valid");
  }

  let highestValidBid: Doc<"bids"> | undefined;
  let reads = 0;

  const committedAfter = scope.afterCreationTime;
  const bids =
    committedAfter === undefined
      ? ctx.db.query("bids").withIndex("by_lot", (q) => {
          const byLot = q.eq("lotId", lotId);
          return scope.from === undefined
            ? byLot
            : byLot.gte("timestamp", scope.from);
        })
      : ctx.db
          .query("bids")
          .withIndex(bidCreationIndex, (q) =>
            q
              .eq("lotId", lotId)
              .eq("saleAssignedAt", undefined)
              .gt("_creationTime", committedAfter)
          );
  for await (const bid of bids) {
    if (++reads > MAX_LEGACY_RANKING_BIDS) {
      // The amount index is safe for a busy legacy lot if no earlier bids
      // exist in the unmarked bid history.
      const from = scope.from;
      const prior =
        committedAfter !== undefined
          ? await ctx.db
              .query("bids")
              .withIndex(bidCreationIndex, (q) =>
                q
                  .eq("lotId", lotId)
                  .eq("saleAssignedAt", undefined)
                  .lte("_creationTime", committedAfter)
              )
              .first()
          : from !== undefined
            ? await ctx.db
                .query("bids")
                .withIndex("by_lot", (q) =>
                  q.eq("lotId", lotId).lt("timestamp", from)
                )
                .first()
            : null;
      if (prior) {
        throw new SettlementReviewRequired(
          "This legacy relist has too many bids to rank safely."
        );
      }
      const [valid, unstated] = await Promise.all([
        findIndexedWinningBid(ctx, lotId, undefined, "valid"),
        findIndexedWinningBid(ctx, lotId, undefined, undefined),
      ]);
      if (!valid) return unstated;
      if (!unstated) return valid;
      return outranksBid(unstated, valid) ? unstated : valid;
    }
    if (bid.saleAssignedAt !== undefined || bid.status === "voided") continue;

    if (!highestValidBid || outranksBid(bid, highestValidBid)) {
      highestValidBid = bid;
    }
  }

  return highestValidBid;
}

/** A lot's bid ranking, or why its bid history cannot be verified. */
export type SettlementRanking =
  | { ok: true; scope: SaleBidScope; winningBid: Doc<"bids"> | undefined }
  | { ok: false; reason: string };

/**
 * Ranks a lot's bids without changing the lot. Use this wherever a read must
 * not move the lot, such as voiding a bid while the sale is live. Settlement
 * uses {@link rankForSettlement}, which sends an unverifiable lot to review.
 *
 * @param ctx - Mutation context.
 * @param lot - The lot to rank.
 * @returns The scoped ranking, or the reason it cannot be verified.
 */
export async function tryRankForSettlement(
  ctx: MutationCtx,
  lot: Doc<"lots">
): Promise<SettlementRanking> {
  try {
    const scope = await saleBidScope(ctx, lot);
    return {
      ok: true,
      scope,
      winningBid: await findWinningBid(ctx, lot._id, scope),
    };
  } catch (error) {
    if (!(error instanceof SettlementReviewRequired)) throw error;
    return { ok: false, reason: error.message };
  }
}

/**
 * Ranks a lot or returns it to admin review when its bid history is ambiguous.
 * @param ctx - Mutation context.
 * @param lot - The lot to settle.
 * @param now - When review was requested.
 * @returns The scoped bid ranking, or null after the lot was moved to review.
 */
export async function rankForSettlement(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  now: number
): Promise<{
  scope: SaleBidScope;
  winningBid: Doc<"bids"> | undefined;
} | null> {
  const ranking = await tryRankForSettlement(ctx, lot);
  if (ranking.ok) {
    return { scope: ranking.scope, winningBid: ranking.winningBid };
  }
  await ctx.db.patch("lots", lot._id, {
    status: "pending_review",
    submittedAt: now,
    auctionId: undefined,
    lotNumber: undefined,
    winnerId: undefined,
    considerationDeadline: undefined,
    currentPrice: lot.startingPrice,
    reviewedAt: undefined,
    reviewedBy: undefined,
    reviewDecision: undefined,
  });
  await adjustLotStatusCounters(ctx, lot.status, "pending_review");
  await syncAuctionLotCount(ctx, lot, {
    status: "pending_review",
    auctionId: undefined,
    hiddenByFlags: lot.hiddenByFlags,
  });
  await logAudit(ctx, {
    action: "LOT_SETTLEMENT_REVIEW",
    targetId: lot._id,
    targetType: "lot",
    system: true,
    details: JSON.stringify({
      auctionId: lot.auctionId,
      lotNumber: lot.lotNumber,
      reason: ranking.reason,
    }),
  });
  return null;
}

/**
 * Check if the reserve price is met given a bid amount.
 * Used to unify reserve logic between settlement and early closure.
 *
 * @param bidAmount - The winning bid amount (must be >= reserve for sale).
 * @param reservePrice - The lot's reserve price.
 * @returns True if the reserve is met, false otherwise.
 */
export function isReserveMet(bidAmount: number, reservePrice: number): boolean {
  return bidAmount >= reservePrice;
}
