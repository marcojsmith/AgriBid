import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { PushMessage } from "./pushDelivery";
import type { NotificationKind } from "./notificationSpecs";
import {
  lotOutcomePushAllows,
  pushMessagesForUser,
  pushSwitchAllows,
  type PushPayload,
} from "./pushToUser";
import { lotCloseTime } from "./lotClose";

/** A lot's watched-lot pushes are at least this far apart (ADR 0024). */
export const LOT_PUSH_WINDOW_MS = 30 * 60 * 1000;

/** South Africa Standard Time is UTC+2 all year. */
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/** Quiet hours start at 21:00 SAST and end at 06:00 SAST. */
const QUIET_START_HOUR = 21;
const QUIET_END_HOUR = 6;

/** Most bids read to find the leader of a lot (bounded, like the other reads). */
const LEADER_SCAN_LIMIT = 50;

/**
 * Whether a moment falls in quiet hours (21:00 to 06:00 SAST), when watched-lot
 * and sale-opening pushes are not sent.
 *
 * @param now - The moment, in epoch milliseconds
 * @returns True during quiet hours
 */
export function isQuietHours(now: number): boolean {
  const hour = new Date(now + SAST_OFFSET_MS).getUTCHours();
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR;
}

/**
 * Whether it is still the night before the quiet hours end (00:00 to 06:00
 * SAST).
 *
 * @param now - The moment, in epoch milliseconds
 * @returns True between midnight and the end of quiet hours
 */
export function isEarlyMorning(now: number): boolean {
  return new Date(now + SAST_OFFSET_MS).getUTCHours() < QUIET_END_HOUR;
}

/**
 * Identifies the final outcome a held watched-lot push was queued for.
 * @param lotId - The lot that closed.
 * @param settledAt - The final settlement timestamp.
 * @param assignedAt - The lot's assignment, when recorded.
 * @returns The push tag for this outcome.
 */
export function lotOutcomePushTag(
  lotId: Id<"lots">,
  settledAt: number,
  assignedAt?: number
): string {
  const tag = `lot-outcome:${lotId}:${String(settledAt)}`;
  return assignedAt === undefined ? tag : `${tag}:${String(assignedAt)}`;
}

/**
 * The throttle row of one user and lot, if a push was sent or held recently.
 *
 * @param ctx - Mutation context
 * @param userId - The recipient
 * @param lotId - The lot
 * @returns The row, or null
 */
async function throttleRow(
  ctx: MutationCtx,
  userId: string,
  lotId: Id<"lots">
): Promise<Doc<"pushThrottle"> | null> {
  return await ctx.db
    .query("pushThrottle")
    .withIndex("by_userId_and_lotId", (q) =>
      q.eq("userId", userId).eq("lotId", lotId)
    )
    .first();
}

/**
 * Schedules the flush that closes a lot's window.
 *
 * @param ctx - Mutation context
 * @param userId - The recipient
 * @param lotId - The lot
 * @param delayMs - When to flush, from now
 */
async function scheduleFlush(
  ctx: MutationCtx,
  userId: string,
  lotId: Id<"lots">,
  delayMs: number
): Promise<void> {
  await ctx.scheduler.runAfter(
    Math.max(0, delayMs),
    internal.push.flushThrottledPush,
    {
      userId,
      lotId,
    }
  );
}

/**
 * The messages for a watched-lot push, limited to one per user and lot per
 * {@link LOT_PUSH_WINDOW_MS}. A push that arrives inside the window is held: the
 * latest state replaces any held one, and the flush at the window's end sends
 * it if it is still current. The in-app row is written by the caller either way.
 *
 * @param ctx - Mutation context
 * @param userId - The recipient
 * @param lotId - The lot the push is about
 * @param kind - The notification kind (the flush rechecks it)
 * @param payload - The push to send, or hold
 * @returns Messages to send now (empty when held)
 */
export async function throttledPushMessages(
  ctx: MutationCtx,
  userId: string,
  lotId: Id<"lots">,
  kind: NotificationKind,
  payload: PushPayload
): Promise<PushMessage[]> {
  const now = Date.now();
  const row = await throttleRow(ctx, userId, lotId);
  if (row !== null && now - row.lastSentAt < LOT_PUSH_WINDOW_MS) {
    await ctx.db.patch("pushThrottle", row._id, {
      pending: { kind, ...payload },
    });
    return [];
  }
  // A new window: send now and keep the row until the window has passed.
  // Every row has exactly one pending flush. A new row schedules it; an
  // existing row already has one, which reschedules itself to the new
  // window's end, so scheduling again here would start a second chain.
  if (row === null) {
    await ctx.db.insert("pushThrottle", { userId, lotId, lastSentAt: now });
    await scheduleFlush(ctx, userId, lotId, LOT_PUSH_WINDOW_MS);
  } else {
    await ctx.db.patch("pushThrottle", row._id, {
      lastSentAt: now,
      pending: undefined,
    });
  }
  return await pushMessagesForUser(ctx, userId, payload);
}

/**
 * The highest valid bidder on a lot, the earliest bid winning a tie (the same
 * rule as the winning bid). Reads at most {@link LEADER_SCAN_LIMIT} bids.
 *
 * @param ctx - Mutation context
 * @param lotId - The lot
 * @returns The leader's id, or undefined when there is no valid bid
 */
async function currentLeaderId(
  ctx: MutationCtx,
  lotId: Id<"lots">
): Promise<string | undefined> {
  const bids = (
    await ctx.db
      .query("bids")
      .withIndex("by_lot_amount", (q) => q.eq("lotId", lotId))
      .order("desc")
      .take(LEADER_SCAN_LIMIT)
  ).filter((bid) => bid.status !== "voided");
  const top = bids[0];
  if (top === undefined) return undefined;
  const tied = bids.filter((bid) => bid.amount === top.amount);
  tied.sort((a, b) => a._creationTime - b._creationTime);
  return tied[0].bidderId;
}

/**
 * Whether a held push still matches the lot's current bidding state or final
 * outcome, and the user still has that push type switched on.
 *
 * @param ctx - Mutation context
 * @param userId - The recipient
 * @param lotId - The lot
 * @param kind - The held notification's kind
 * @param tag - The held notification's push tag
 * @returns True when the push should be sent
 */
async function stillCurrent(
  ctx: MutationCtx,
  userId: string,
  lotId: Id<"lots">,
  kind: NotificationKind,
  tag: string
): Promise<boolean> {
  const lot = await ctx.db.get("lots", lotId);
  if (kind === "watchedLotSold" || kind === "watchedLotNotSold") {
    const status = kind === "watchedLotSold" ? "sold" : "unsold";
    if (
      lot?.status !== status ||
      lot.hiddenByFlags === true ||
      lot.settledAt === undefined ||
      tag !== lotOutcomePushTag(lotId, lot.settledAt, lot.saleAssignedAt) ||
      !(await lotOutcomePushAllows(ctx, userId))
    ) {
      return false;
    }
    const watch = await ctx.db
      .query("watchlist")
      .withIndex("by_user_lot", (q) =>
        q.eq("userId", userId).eq("lotId", lotId)
      )
      .first();
    return watch !== null;
  }
  if (lot?.status !== "assigned") return false;
  const sale = lot.auctionId
    ? await ctx.db.get("auctions", lot.auctionId)
    : null;
  if (sale === null) return false;
  if (lotCloseTime(lot, sale) <= Date.now()) return false;
  if (!(await pushSwitchAllows(ctx, userId, "notificationsWatchedLots"))) {
    return false;
  }
  if (kind === "outbid") {
    return (await currentLeaderId(ctx, lotId)) !== userId;
  }
  return true;
}

/**
 * Runs at the end of a lot's window. Sends the held push when it is still
 * current and it is not quiet hours, then opens the next window. Otherwise the
 * held push is dropped. A row with nothing held is deleted, so the table only
 * holds users with a push in the last 30 minutes.
 *
 * @param ctx - Mutation context
 * @param args - Whose lot
 * @param args.userId - The recipient
 * @param args.lotId - The lot
 */
export async function flushThrottled(
  ctx: MutationCtx,
  args: { userId: string; lotId: Id<"lots"> }
): Promise<void> {
  const row = await throttleRow(ctx, args.userId, args.lotId);
  if (row === null) return;
  const now = Date.now();
  const elapsed = now - row.lastSentAt;
  if (elapsed < LOT_PUSH_WINDOW_MS) {
    // A newer window has started: move this flush to that window's end.
    await scheduleFlush(
      ctx,
      args.userId,
      args.lotId,
      LOT_PUSH_WINDOW_MS - elapsed
    );
    return;
  }
  const held = row.pending;
  if (held === undefined) {
    await ctx.db.delete("pushThrottle", row._id);
    return;
  }
  await ctx.db.patch("pushThrottle", row._id, { pending: undefined });
  const { kind, ...payload } = held;
  if (
    isQuietHours(now) ||
    !(await stillCurrent(ctx, args.userId, args.lotId, kind, payload.tag))
  ) {
    await ctx.db.delete("pushThrottle", row._id);
    return;
  }
  const messages = await pushMessagesForUser(ctx, args.userId, payload);
  if (messages.length > 0) {
    await ctx.scheduler.runAfter(0, internal.pushNode.sendPushBatch, {
      messages,
    });
  }
  await ctx.db.patch("pushThrottle", row._id, { lastSentAt: now });
  await scheduleFlush(ctx, args.userId, args.lotId, LOT_PUSH_WINDOW_MS);
}
