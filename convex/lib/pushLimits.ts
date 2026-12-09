import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { PushMessage } from "./pushDelivery";
import { pushMessagesForUser, type PushPayload } from "./pushToUser";

/** A lot's watched-lot pushes are at least this far apart (ADR 0024). */
export const LOT_PUSH_WINDOW_MS = 30 * 60 * 1000;

/** South Africa Standard Time is UTC+2 all year. */
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/** Quiet hours start at 21:00 SAST and end at 06:00 SAST. */
const QUIET_START_HOUR = 21;
const QUIET_END_HOUR = 6;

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
 * The messages for a watched-lot push, limited to one per user and lot per
 * {@link LOT_PUSH_WINDOW_MS}. Inside the window the push is held: the latest
 * state replaces any held one, and a single flush is scheduled for the window's
 * end. The in-app row is written by the caller either way.
 *
 * @param ctx - Mutation context
 * @param userId - The recipient
 * @param lotId - The lot the push is about
 * @param payload - The push to send, or hold
 * @returns Messages to send now (empty when held)
 */
export async function throttledPushMessages(
  ctx: MutationCtx,
  userId: string,
  lotId: Id<"lots">,
  payload: PushPayload
): Promise<PushMessage[]> {
  const now = Date.now();
  const row = await ctx.db
    .query("pushThrottle")
    .withIndex("by_user_lot", (q) => q.eq("userId", userId).eq("lotId", lotId))
    .first();
  if (row === null) {
    await ctx.db.insert("pushThrottle", {
      userId,
      lotId,
      lastSentAt: now,
      flushScheduled: false,
    });
    return await pushMessagesForUser(ctx, userId, payload);
  }
  if (now - row.lastSentAt >= LOT_PUSH_WINDOW_MS) {
    await ctx.db.patch("pushThrottle", row._id, { lastSentAt: now });
    return await pushMessagesForUser(ctx, userId, payload);
  }
  await ctx.db.patch("pushThrottle", row._id, { pending: payload });
  if (!row.flushScheduled) {
    await ctx.db.patch("pushThrottle", row._id, { flushScheduled: true });
    await ctx.scheduler.runAfter(
      row.lastSentAt + LOT_PUSH_WINDOW_MS - now,
      internal.push.flushThrottledPush,
      { userId, lotId }
    );
  }
  return [];
}

/**
 * Sends the latest held push for a user and lot when the window has ended.
 * A flush inside quiet hours drops the held push: it is stale and the in-app
 * row already shows the latest state.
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
  const row = await ctx.db
    .query("pushThrottle")
    .withIndex("by_user_lot", (q) =>
      q.eq("userId", args.userId).eq("lotId", args.lotId)
    )
    .first();
  if (row === null) return;
  const now = Date.now();
  const pending = row.pending;
  const send = pending !== undefined && !isQuietHours(now);
  await ctx.db.patch("pushThrottle", row._id, {
    flushScheduled: false,
    pending: undefined,
    lastSentAt: send ? now : row.lastSentAt,
  });
  if (!send || pending === undefined) return;
  const messages = await pushMessagesForUser(ctx, args.userId, pending);
  if (messages.length > 0) {
    await ctx.scheduler.runAfter(0, internal.pushNode.sendPushBatch, {
      messages,
    });
  }
}
