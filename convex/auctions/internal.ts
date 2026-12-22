import { ConvexError, v, type Infer } from "convex/values";

import { internalMutation } from "../_generated/server";
import { internal } from "../_generated/api";
import { updateCounter, logAudit } from "../admin_utils";
import { logActivity } from "../userActivity";
import { deleteOwnedLotFiles } from "../lib/uploads";
import {
  formatNotificationRand,
  notify,
  notifyBestEffort,
  saleScope,
  sendPushFor,
} from "../lib/notify";
import { lotOutcomePushTag } from "../lib/pushLimits";
import { createLotPayment } from "../lib/lotPayments";
import { sellerPercentFee } from "../lib/buyerTotal";
import { adjustLotStatusCounters } from "../lots/mutations/helpers";
import {
  deleteAuctionEngagementScores,
  removeLotWatchData,
  syncAuctionLotCount,
} from "../lib/lotCounters";
import {
  isBuyerPercentageFee,
  resolveBuyerPremium,
  type ResolvedBuyerPremium,
} from "../lib/buyerPremium";
import {
  isSellerPercentageFee,
  resolveSellerCommission,
} from "../lib/sellerCommission";
import {
  AUTO_BID_TIMESTAMP_OFFSET,
  DRAFT_RETENTION_MS,
  CLEANUP_BATCH_SIZE,
  DRAFT_RETENTION_DAYS,
  SETTLEMENT_BATCH_SIZE,
  CONSIDERATION_WINDOW_MS,
} from "../constants";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * A fee line item derived from a lot's auction-level defaults (the values
 * snapshotted onto the lot at assignment time).
 */
export interface ResolvedDefaultFee {
  appliedTo: "buyer" | "seller";
  /** Where the rate came from: the auction snapshot or the platform default. */
  source: "auction" | "platform";
  /** Display name shared by live estimates and the persisted ledger row. */
  feeName: string;
  rate: number;
  calculatedAmount: number;
}

/** Ledger/display name of an auction-snapshot buyer premium. */
export const AUCTION_BUYER_FEE_NAME = "Auction Buyer Premium";
/** Ledger/display name of a seller commission from the auction snapshot. */
export const AUCTION_SELLER_FEE_NAME = "Auction Seller Commission";
/** Ledger/display name of the platform default buyer premium. */
export const PLATFORM_BUYER_FEE_NAME = "Buyer Premium";

const MAX_LEGACY_ASSIGNMENTS = 16;
const MAX_LEGACY_RANKING_BIDS = 200;
const assignedBidIndex =
  "by_lotId_and_saleAssignedAt_and_status_and_amount_and_timestamp";
const bidCreationIndex = "by_lotId_and_saleAssignedAt";

class SettlementReviewRequired extends Error {}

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

async function findIndexedWinningBid(
  ctx: MutationCtx,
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
  if (!top) return undefined;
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
 * Finds the highest valid bid in the assignment, breaking ties by timestamp.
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
  let highestAmount = -Infinity;
  let earliestTimestamp = Infinity;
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
      return unstated.amount > valid.amount ||
        (unstated.amount === valid.amount &&
          unstated.timestamp < valid.timestamp)
        ? unstated
        : valid;
    }
    if (bid.saleAssignedAt !== undefined || bid.status === "voided") continue;

    if (
      bid.amount > highestAmount ||
      (bid.amount === highestAmount && bid.timestamp < earliestTimestamp)
    ) {
      highestValidBid = bid;
      highestAmount = bid.amount;
      earliestTimestamp = bid.timestamp;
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

/**
 * Compute the buyer/seller fee line items implied by a lot's snapshotted
 * auction fee defaults (`resolvedBuyerPremiumPct`/`resolvedSellerCommissionPct`).
 *
 * Used for live (unsettled) estimates and by settlement, which persists each
 * returned line as a `lotFees` row (`source` "auction"/"platform", no `feeId`)
 * so a settled lot's fees are read back from the ledger, never re-derived.
 *
 * The buyer side comes from the single resolved premium
 * (`resolveBuyerPremium`): it is derived only when that premium has a rate
 * (auction snapshot or platform default), never when buyer percentage fee rows
 * are the premium.
 *
 * @param lot - The lot whose resolved defaults should be applied.
 * @param salePrice - The price the percentages are applied to.
 * @param buyerPremium - The lot's single resolved buyer premium.
 * @returns Zero, one, or two fee line items (buyer and/or seller).
 */
export function computeResolvedDefaultFees(
  lot: Doc<"lots">,
  salePrice: number,
  buyerPremium: ResolvedBuyerPremium
): ResolvedDefaultFee[] {
  const fees: ResolvedDefaultFee[] = [];

  if (buyerPremium.rate !== undefined) {
    const fromAuction = buyerPremium.source === "snapshot";
    fees.push({
      appliedTo: "buyer",
      source: fromAuction ? "auction" : "platform",
      feeName: fromAuction ? AUCTION_BUYER_FEE_NAME : PLATFORM_BUYER_FEE_NAME,
      rate: buyerPremium.rate,
      calculatedAmount: Math.round(salePrice * buyerPremium.rate * 100) / 100,
    });
  }

  const sellerCommission = resolveSellerCommission(lot);
  if (sellerCommission.rate !== undefined) {
    fees.push({
      appliedTo: "seller",
      source: "auction",
      feeName: AUCTION_SELLER_FEE_NAME,
      rate: sellerCommission.rate,
      calculatedAmount: sellerPercentFee(
        salePrice,
        sellerCommission.rate,
        "fraction"
      ),
    });
  }

  return fees;
}

/**
 * Calculate fees for a lot and persist them to the database.
 * Evaluates all active platform fees and creates lotFee records
 * based on each fee's configuration (percentage or fixed, buyer/seller/both).
 * Includes an idempotency guard to skip duplicate inserts.
 *
 * The buyer premium is applied exactly once (see `resolveBuyerPremium`): the
 * auction snapshot or the platform default, or, when neither applies, the
 * active buyer percentage `platformFees` rows. The seller commission is applied
 * exactly once the same way (see `resolveSellerCommission`): the auction
 * snapshot, or else the active seller percentage rows. Fixed fees stay
 * additive.
 *
 * Everything charged is persisted to `lotFees` (the ledger): fee-row charges
 * with `source` "fee_row" and a `feeId`, and the resolved snapshot/default
 * premium and commission with `source` "auction"/"platform" and no `feeId`.
 * Fee reads of a settled lot use only these rows, so later changes to fee
 * rows, `buyer_premium_pct` or auction defaults never alter them. Re-running
 * is idempotent (existing ledger rows are never re-inserted or re-counted).
 *
 * Updates aggregate fee counters (buyerTotal, sellerTotal) for efficient
 * dashboard statistics without full-table scans.
 *
 * @param ctx - The mutation context for database operations.
 * @param lot - The lot document to calculate fees for.
 * @param salesVolume - Optional override for the sale price (e.g. actual winning amount).
 * @returns Promise<void>
 * Side effects: writes new lotFee records to the database, emits audit log entries.
 * @throws Error if database operations fail.
 */
export async function calculateAndRecordFees(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  salesVolume?: number
): Promise<void> {
  const activeFees = await ctx.db
    .query("platformFees")
    .withIndex("by_active", (q) => q.eq("isActive", true))
    .collect();

  const salePrice = salesVolume ?? lot.currentPrice;
  // Exactly one buyer premium: the auction snapshot, the active buyer % fee
  // rows, or the platform default. Buyer % rows are skipped unless they are it.
  const buyerPremium = await resolveBuyerPremium(ctx, lot);
  const defaultFees = computeResolvedDefaultFees(lot, salePrice, buyerPremium);
  const chargeBuyerSide = (fee: Doc<"platformFees">): boolean =>
    buyerPremium.source === "feeRows" || !isBuyerPercentageFee(fee);
  // Likewise exactly one seller commission: the auction snapshot, or the active
  // seller % fee rows. Seller % rows are skipped when the snapshot applies.
  const sellerCommission = resolveSellerCommission(lot);
  const chargeSellerSide = (fee: Doc<"platformFees">): boolean =>
    sellerCommission.source === "feeRows" || !isSellerPercentageFee(fee);

  if (activeFees.length === 0 && defaultFees.length === 0) {
    return;
  }

  const now = Date.now();
  let totalFees = 0;
  let buyerFeesAdded = 0;
  let sellerFeesAdded = 0;

  const existingRows = await ctx.db
    .query("lotFees")
    .withIndex("by_lot", (q) => q.eq("lotId", lot._id))
    .collect();

  for (const fee of activeFees) {
    const rawAmount =
      fee.feeType === "percentage" ? salePrice * fee.value : fee.value;
    const calculatedAmount = Math.round(rawAmount * 100) / 100;
    // The seller's share uses the payout's exact cents rule (ADR 0023); the
    // buyer's keeps its rounding, so buyer totals are unchanged.
    const sellerAmount =
      fee.feeType === "percentage"
        ? sellerPercentFee(salePrice, fee.value, "fraction")
        : calculatedAmount;

    if (
      (fee.appliesTo === "both" || fee.appliesTo === "seller") &&
      chargeSellerSide(fee)
    ) {
      const existing = await ctx.db
        .query("lotFees")
        .withIndex("by_lot_fee_applied", (q) =>
          q.eq("lotId", lot._id).eq("feeId", fee._id).eq("appliedTo", "seller")
        )
        .first();

      if (!existing) {
        await ctx.db.insert("lotFees", {
          lotId: lot._id,
          feeId: fee._id,
          source: "fee_row",
          feeName: fee.name,
          appliedTo: "seller",
          feeType: fee.feeType,
          rate: fee.value,
          salePrice,
          calculatedAmount: sellerAmount,
          createdAt: now,
        });
        totalFees += sellerAmount;
        sellerFeesAdded += sellerAmount;
      }
    }

    if (
      (fee.appliesTo === "both" || fee.appliesTo === "buyer") &&
      chargeBuyerSide(fee)
    ) {
      const existing = await ctx.db
        .query("lotFees")
        .withIndex("by_lot_fee_applied", (q) =>
          q.eq("lotId", lot._id).eq("feeId", fee._id).eq("appliedTo", "buyer")
        )
        .first();

      if (!existing) {
        await ctx.db.insert("lotFees", {
          lotId: lot._id,
          feeId: fee._id,
          source: "fee_row",
          feeName: fee.name,
          appliedTo: "buyer",
          feeType: fee.feeType,
          rate: fee.value,
          salePrice,
          calculatedAmount,
          createdAt: now,
        });
        totalFees += calculatedAmount;
        buyerFeesAdded += calculatedAmount;
      }
    }
  }

  for (const fee of defaultFees) {
    const alreadyRecorded = existingRows.some(
      (row) =>
        row.appliedTo === fee.appliedTo &&
        (row.source === "auction" || row.source === "platform")
    );
    if (alreadyRecorded) continue;

    await ctx.db.insert("lotFees", {
      lotId: lot._id,
      source: fee.source,
      feeName: fee.feeName,
      appliedTo: fee.appliedTo,
      feeType: "percentage",
      rate: fee.rate,
      salePrice,
      calculatedAmount: fee.calculatedAmount,
      createdAt: now,
    });
    totalFees += fee.calculatedAmount;
    if (fee.appliedTo === "buyer") {
      buyerFeesAdded += fee.calculatedAmount;
    } else {
      sellerFeesAdded += fee.calculatedAmount;
    }
  }

  if (buyerFeesAdded > 0) {
    await updateCounter(ctx, "lotFees", "buyerTotal", buyerFeesAdded);
  }
  if (sellerFeesAdded > 0) {
    await updateCounter(ctx, "lotFees", "sellerTotal", sellerFeesAdded);
  }

  if (totalFees > 0) {
    await logAudit(ctx, {
      action: "CALCULATE_FEES",
      targetId: lot._id,
      targetType: "lot",
      details: `Calculated ${totalFees.toFixed(2)} in fees for lot ${lot.title}`,
    });
  }
}

/**
 * Log activity-feed entries for a settled lot.
 *
 * Records `listing_sold` for the seller when the lot sold, and `bid_won`
 * for the winner when there is one. Shared by both settlement paths (manual
 * early closure and expiry settlement) so they stay consistent.
 *
 * @param ctx - The mutation context.
 * @param lot - The settled lot document (pre-patch snapshot).
 * @param finalStatus - The settlement outcome ("sold" or "unsold").
 * @param winnerId - The winning bidder's user ID, when the lot sold.
 */
export async function logAuctionSettlementActivity(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  finalStatus: "sold" | "unsold",
  winnerId?: string
): Promise<void> {
  if (finalStatus === "sold") {
    await logActivity(ctx, {
      userId: lot.sellerId,
      type: "listing_sold",
      description: `Listing sold for R${lot.currentPrice.toLocaleString("en-ZA")}`,
      relatedId: lot._id,
    });
  }

  if (winnerId !== undefined) {
    await logActivity(ctx, {
      userId: winnerId,
      type: "bid_won",
      description: `Won auction for R${lot.currentPrice.toLocaleString("en-ZA")}`,
      relatedId: lot._id,
    });
  }
}

export { formatNotificationRand, notify };

const OUTCOME_PAGE_SIZE = 100;
const lotOutcomeValidator = v.union(
  v.object({
    status: v.literal("sold"),
    winnerId: v.string(),
    amount: v.number(),
  }),
  v.object({ status: v.literal("unsold"), reason: v.optional(v.string()) })
);
type LotOutcome = Infer<typeof lotOutcomeValidator>;

function outcomeKey(
  prefix: string,
  lotId: Id<"lots">,
  auctionId: Id<"auctions"> | undefined,
  assignedAt: number | undefined
): string {
  const key = `${prefix}:${lotId}:${saleScope(auctionId)}`;
  return assignedAt === undefined ? key : `${key}:${String(assignedAt)}`;
}

/**
 * Queues a final outcome with the lot details from the sale that just closed.
 * @param ctx - Mutation context.
 * @param lot - The lot before any sale fields are cleared.
 * @param settledAt - The final settlement timestamp.
 * @param outcome - The result of the sale.
 * @param scope - The bid scope already resolved during settlement, when available.
 */
export async function scheduleLotOutcome(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  settledAt: number,
  outcome: LotOutcome,
  scope?: SaleBidScope
): Promise<void> {
  try {
    const bidScope =
      scope ??
      (await saleBidScope(ctx, lot).catch((error: unknown) => {
        // A forced unsold outcome can still notify watchers when bidder
        // membership cannot be verified from the legacy history.
        if (error instanceof SettlementReviewRequired) return undefined;
        throw error;
      }));
    await ctx.scheduler.runAfter(
      0,
      internal.auctions.internal.notifyLotOutcome,
      {
        lotId: lot._id,
        auctionId: lot.auctionId,
        sellerId: lot.sellerId,
        lotTitle: lot.title,
        lotNumber: lot.lotNumber,
        bidsFrom: bidScope?.from,
        bidsAfterCreationTime: bidScope?.afterCreationTime,
        saleAssignedAt: bidScope?.assignedAt,
        settledAt,
        outcome,
        audience: bidScope ? "bidders" : "watchers",
        cursor: null,
      }
    );
  } catch (error) {
    console.error(`Could not queue outcome notices for lot ${lot._id}`, error);
  }
}

/**
 * Tells the seller their lot sold and queues the bidder and watcher notices.
 * The winner gets the payment notice from `createLotPayment`.
 *
 * @param ctx - The mutation context.
 * @param lot - The lot that sold.
 * @param amount - The winning bid.
 * @param winnerId - The buyer who won.
 * @param settledAt - The final settlement timestamp.
 * @param scope - The bid scope used to select the winner.
 */
export async function notifySale(
  ctx: MutationCtx,
  lot: Doc<"lots">,
  amount: number,
  winnerId: string,
  settledAt: number,
  scope?: SaleBidScope
): Promise<void> {
  const target = { type: "lot" as const, lotId: lot._id };
  const snapshot = { lotTitle: lot.title, lotNumber: lot.lotNumber, amount };
  await notifyBestEffort(ctx, {
    recipientId: lot.sellerId,
    kind: "lotSold",
    target,
    snapshot,
    eventKey: outcomeKey("sold", lot._id, lot.auctionId, lot.saleAssignedAt),
  });
  await scheduleLotOutcome(
    ctx,
    lot,
    settledAt,
    {
      status: "sold",
      winnerId,
      amount,
    },
    scope
  );
}

/** Continues sold-lot jobs already queued when the paging worker is deployed. */
export const notifyLotLost = internalMutation({
  args: {
    lotId: v.id("lots"),
    auctionId: v.optional(v.id("auctions")),
    winnerId: v.string(),
    amount: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const lot = await ctx.db.get("lots", args.lotId);
    if (lot?.status === "sold" && lot.auctionId === args.auctionId) {
      await scheduleLotOutcome(ctx, lot, lot.settledAt ?? Date.now(), {
        status: "sold",
        winnerId: args.winnerId,
        amount: args.amount,
      });
    }
    return null;
  },
});

/** Writes one page of final notices and schedules the next cursor. */
export const notifyLotOutcome = internalMutation({
  args: {
    lotId: v.id("lots"),
    auctionId: v.optional(v.id("auctions")),
    sellerId: v.string(),
    lotTitle: v.string(),
    lotNumber: v.optional(v.number()),
    bidsFrom: v.optional(v.number()),
    bidsAfterCreationTime: v.optional(v.number()),
    saleAssignedAt: v.optional(v.number()),
    settledAt: v.number(),
    outcome: lotOutcomeValidator,
    audience: v.union(v.literal("bidders"), v.literal("watchers")),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { lotId, settledAt, outcome, audience, cursor } = args;
    const sold = outcome.status === "sold";
    const forBidders = audience === "bidders";
    const lot = await ctx.db.get("lots", lotId);
    const current =
      lot?.status === outcome.status &&
      lot.settledAt === settledAt &&
      lot.saleAssignedAt === args.saleAssignedAt &&
      lot.hiddenByFlags !== true &&
      (!sold || lot.auctionId === args.auctionId);
    const target = { type: "lot" as const, lotId };
    const snapshot = {
      lotTitle: args.lotTitle,
      lotNumber: args.lotNumber,
      amount:
        forBidders && sold && current && lot.currentPrice === outcome.amount
          ? outcome.amount
          : undefined,
      reason: forBidders && !sold ? outcome.reason : undefined,
    };
    const kind = forBidders
      ? sold
        ? "lotLost"
        : "bidNotSold"
      : sold
        ? "watchedLotSold"
        : "watchedLotNotSold";
    // The bidder pass writes this same key before the watcher pass starts.
    const eventKey = outcomeKey(
      sold ? "lost" : "not-sold",
      lotId,
      args.auctionId,
      args.saleAssignedAt
    );
    const options = {
      cursor,
      numItems: OUTCOME_PAGE_SIZE,
      maximumRowsRead: OUTCOME_PAGE_SIZE,
    };
    const committedAfter = args.bidsAfterCreationTime;
    const result = forBidders
      ? args.saleAssignedAt !== undefined
        ? await ctx.db
            .query("bids")
            .withIndex(assignedBidIndex, (q) =>
              q
                .eq("lotId", lotId)
                .eq("saleAssignedAt", args.saleAssignedAt)
                .eq("status", "valid")
            )
            .filter((q) => q.lt(q.field("_creationTime"), settledAt + 1))
            .paginate(options)
        : committedAfter !== undefined
          ? await ctx.db
              .query("bids")
              .withIndex(bidCreationIndex, (q) =>
                q
                  .eq("lotId", lotId)
                  .eq("saleAssignedAt", undefined)
                  .gt("_creationTime", committedAfter)
                  .lt("_creationTime", settledAt + 1)
              )
              .paginate(options)
          : await ctx.db
              .query("bids")
              .withIndex("by_lot", (q) => {
                const byLot = q.eq("lotId", lotId);
                const lastTimestamp = settledAt + AUTO_BID_TIMESTAMP_OFFSET;
                return args.bidsFrom === undefined
                  ? byLot.lte("timestamp", lastTimestamp)
                  : byLot
                      .gte("timestamp", args.bidsFrom)
                      .lte("timestamp", lastTimestamp);
              })
              .filter((q) =>
                q.and(
                  q.eq(q.field("saleAssignedAt"), undefined),
                  q.lt(q.field("_creationTime"), settledAt + 1)
                )
              )
              .paginate(options)
      : await ctx.db
          .query("watchlist")
          // Creation times can be fractional within the settlement millisecond.
          .withIndex("by_lot", (q) =>
            q.eq("lotId", lotId).lt("_creationTime", settledAt + 1)
          )
          .paginate(options);

    const recipients = new Set<string>();
    for (const entry of result.page) {
      if ("bidderId" in entry) {
        if (entry.status !== "voided") recipients.add(entry.bidderId);
      } else {
        recipients.add(entry.userId);
      }
    }
    const pushNoticeIds: Id<"notifications">[] = [];
    for (const recipientId of recipients) {
      if (
        recipientId === args.sellerId ||
        (sold && recipientId === outcome.winnerId)
      )
        continue;
      const noticeId = await notify(ctx, {
        recipientId,
        kind,
        target,
        snapshot,
        eventKey,
        push: false,
      });
      if (!forBidders && current && noticeId !== null)
        pushNoticeIds.push(noticeId);
    }

    if (forBidders || !result.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.auctions.internal.notifyLotOutcome,
        {
          ...args,
          audience: result.isDone ? "watchers" : audience,
          cursor: result.isDone ? null : result.continueCursor,
        }
      );
    }
    // Push has its own transaction and can never undo this page or its cursor.
    if (pushNoticeIds.length > 0) {
      try {
        await ctx.scheduler.runAfter(
          0,
          internal.auctions.internal.pushLotOutcome,
          {
            lotId,
            settledAt,
            saleAssignedAt: args.saleAssignedAt,
            status: outcome.status,
            noticeIds: pushNoticeIds,
          }
        );
      } catch (error) {
        console.error(`Could not queue outcome pushes for lot ${lotId}`, error);
      }
    }
    return null;
  },
});

/** Prepares push for a committed watcher page without affecting inbox delivery. */
export const pushLotOutcome = internalMutation({
  args: {
    lotId: v.id("lots"),
    settledAt: v.number(),
    saleAssignedAt: v.optional(v.number()),
    status: v.union(v.literal("sold"), v.literal("unsold")),
    noticeIds: v.array(v.id("notifications")),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { lotId, settledAt, saleAssignedAt, status, noticeIds }
  ) => {
    const lot = await ctx.db.get("lots", lotId);
    if (
      lot?.status !== status ||
      lot.settledAt !== settledAt ||
      lot.saleAssignedAt !== saleAssignedAt ||
      lot.hiddenByFlags === true
    )
      return null;
    const kind = status === "sold" ? "watchedLotSold" : "watchedLotNotSold";
    const tag = lotOutcomePushTag(lotId, settledAt, saleAssignedAt);
    try {
      for (const noticeId of noticeIds) {
        const row = await ctx.db.get("notifications", noticeId);
        if (
          row?.kind !== kind ||
          row.target?.type !== "lot" ||
          row.target.lotId !== lotId ||
          row.link === undefined
        )
          continue;
        await sendPushFor(
          ctx,
          { kind, recipientId: row.recipientId, target: row.target },
          {
            title: row.title,
            body: row.message,
            url: row.link,
            tag,
          }
        );
      }
    } catch (error) {
      console.error(`Could not prepare outcome pushes for lot ${lotId}`, error);
    }
    return null;
  },
});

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
  // "48 hours from close": count from when bidding on the lot ended (its
  // soft-close extension, else the sale's end), not from when settlement ran.
  // An admin early close ends it now, so the window starts now.
  const auction = lot.auctionId
    ? await ctx.db.get("auctions", lot.auctionId)
    : null;
  const closesAt = lot.extendedEndTime ?? auction?.endTime;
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
  if (ranking === null) return "pending_review";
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

/** Internal mutation: expire overdue under-consideration lots to unsold. */
export const expireConsiderationLots = internalMutation({
  args: {},
  returns: v.object({ expired: v.number(), hasMore: v.boolean() }),
  handler: expireConsiderationLotsHandler,
});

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

/**
 * Internal mutation to settle auctions that have reached their end time.
 */
export const settleExpiredLots = internalMutation({
  args: {},
  returns: v.object({ settled: v.number(), hasMore: v.boolean() }),
  handler: async (ctx) => await settleExpiredLotsHandler(ctx, { manual: true }),
});

/**
 * Handler for cleaning up abandoned draft lots.
 * Uses batching to stay within Convex mutation limits.
 *
 * @param ctx - The mutation context.
 * @param args - The arguments for the cleanup.
 * @param args.system - Whether this is a system-initiated cleanup (default: true).
 * @returns Object containing the number of deleted lots and errors encountered.
 */
export const cleanupDraftsHandler = async (
  ctx: MutationCtx,
  args: { system?: boolean } = { system: true }
) => {
  const cutoffTime = Date.now() - DRAFT_RETENTION_MS;

  // Process in batches to avoid hitting Convex limits. A draft is abandoned
  // when its last seller save (`updatedAt`, set by the Sell wizard, withdraw
  // and reopening a rejected lot) is past the cutoff, not just its creation:
  // a lot created long ago and withdrawn yesterday must survive. Rows from
  // before `updatedAt` existed fall back to their creation time. Both reads
  // are index ranges, so recently saved drafts are never scanned.
  const legacyDrafts = await ctx.db
    .query("lots")
    .withIndex("by_status_and_updatedAt", (q) =>
      q
        .eq("status", "draft")
        .eq("updatedAt", undefined)
        .lte("_creationTime", cutoffTime)
    )
    .take(CLEANUP_BATCH_SIZE);
  const savedDrafts =
    legacyDrafts.length < CLEANUP_BATCH_SIZE
      ? await ctx.db
          .query("lots")
          .withIndex("by_status_and_updatedAt", (q) =>
            q
              .eq("status", "draft")
              .gte("updatedAt", 0)
              .lte("updatedAt", cutoffTime)
          )
          .take(CLEANUP_BATCH_SIZE - legacyDrafts.length)
      : [];
  const oldDrafts = [...legacyDrafts, ...savedDrafts];

  let deleted = 0;
  let errors = 0;

  for (const lot of oldDrafts) {
    try {
      // Only files this lot owns are deleted; legacy or shared files stay.
      await deleteOwnedLotFiles(ctx, lot);

      await removeLotWatchData(ctx, lot._id);
      await ctx.db.delete("lots", lot._id);
      deleted++;
    } catch (e) {
      console.error(`Failed to delete draft lot: ${lot._id}`, e);
      errors++;
    }
  }

  if (deleted > 0) {
    await logAudit(ctx, {
      action: "CLEANUP_DRAFT_LOTS",
      targetType: "system",
      system: args.system ?? true,
      details: JSON.stringify({
        deletedCount: deleted,
        errorCount: errors,
        cutoffTime: new Date(cutoffTime).toISOString(),
        retentionDays: DRAFT_RETENTION_DAYS,
      }),
    });

    await updateCounter(ctx, "lots", "total", -deleted);
    await updateCounter(ctx, "lots", "draft", -deleted);
  }

  console.warn(
    `Cleanup: deleted ${deleted.toString()} draft lots, ${errors.toString()} errors`
  );

  return { deleted, errors };
};

/**
 * Internal mutation to clean up old draft lots.
 * Deletes drafts older than 30 days and their associated storage.
 */
export const cleanupDrafts = internalMutation({
  args: {},
  returns: v.object({
    deleted: v.number(),
    errors: v.number(),
  }),
  handler: cleanupDraftsHandler,
});
