import { v, type Infer, type ObjectType } from "convex/values";

import { internal } from "../../_generated/api";
import { logActivity } from "../../userActivity";
import {
  notify,
  notifyBestEffort,
  saleScope,
  sendPushFor,
} from "../../lib/notify";
import { lotOutcomePushTag } from "../../lib/pushLimits";
import { emitWebhook } from "../../lib/webhookEvents";
import { isDemoBidder } from "../../lib/wbtImport";
import { AUTO_BID_TIMESTAMP_OFFSET } from "../../constants";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import {
  assignedBidIndex,
  bidCreationIndex,
  saleBidScope,
  SettlementReviewRequired,
  type SaleBidScope,
} from "./ranking";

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

/**
 * Builds the per-sale idempotency key for an outcome notice.
 * @param prefix - The kind of outcome.
 * @param lotId - The lot.
 * @param auctionId - The sale the lot closed in.
 * @param assignedAt - The lot's assignment marker, when it has one.
 * @returns The event key.
 */
export function outcomeKey(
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
  // Demo bidders' wins are not sales.
  if (!isDemoBidder(winnerId)) {
    await emitWebhook(ctx, {
      type: "lot.sold",
      lotId: lot._id,
      soldPrice: amount,
      occurredAt: settledAt,
    });
  }
}

/** Arguments of `notifyLotLost`. */
export const notifyLotLostArgs = {
  lotId: v.id("lots"),
  auctionId: v.optional(v.id("auctions")),
  winnerId: v.string(),
  amount: v.number(),
};

/**
 * Continues sold-lot jobs already queued when the paging worker is deployed.
 * @param ctx - Mutation context.
 * @param args - The queued job's arguments.
 * @returns Null.
 */
export async function notifyLotLostHandler(
  ctx: MutationCtx,
  args: ObjectType<typeof notifyLotLostArgs>
): Promise<null> {
  const lot = await ctx.db.get("lots", args.lotId);
  if (lot?.status === "sold" && lot.auctionId === args.auctionId) {
    await scheduleLotOutcome(ctx, lot, lot.settledAt ?? Date.now(), {
      status: "sold",
      winnerId: args.winnerId,
      amount: args.amount,
    });
  }
  return null;
}

/** Arguments of `notifyLotOutcome`. */
export const notifyLotOutcomeArgs = {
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
};

/**
 * Writes one page of final notices and schedules the next cursor.
 * @param ctx - Mutation context.
 * @param args - The sale snapshot, outcome, audience and cursor.
 * @returns Null.
 */
export async function notifyLotOutcomeHandler(
  ctx: MutationCtx,
  args: ObjectType<typeof notifyLotOutcomeArgs>
): Promise<null> {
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
}

/** Arguments of `pushLotOutcome`. */
export const pushLotOutcomeArgs = {
  lotId: v.id("lots"),
  settledAt: v.number(),
  saleAssignedAt: v.optional(v.number()),
  status: v.union(v.literal("sold"), v.literal("unsold")),
  noticeIds: v.array(v.id("notifications")),
};

/**
 * Prepares push for a committed watcher page without affecting inbox delivery.
 * @param ctx - Mutation context.
 * @param args - The sale identity and the page's notices.
 * @param args.lotId - The lot.
 * @param args.settledAt - The final settlement timestamp.
 * @param args.saleAssignedAt - The lot's assignment marker.
 * @param args.status - The outcome status.
 * @param args.noticeIds - The inbox rows to push.
 * @returns Null.
 */
export async function pushLotOutcomeHandler(
  ctx: MutationCtx,
  {
    lotId,
    settledAt,
    saleAssignedAt,
    status,
    noticeIds,
  }: ObjectType<typeof pushLotOutcomeArgs>
): Promise<null> {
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
}
