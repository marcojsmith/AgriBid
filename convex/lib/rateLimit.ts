/**
 * Per-user limits on public writes. One `rateLimits` row per user and action
 * holds the current window and the calls made in it, so writes that create no
 * row of their own (edits, upload URLs) can be limited too.
 *
 * Every limit sits well above what the app's own screens can do; it exists to
 * stop a script, not to slow a person down. Admins are not limited. A refused
 * or failed call is rolled back with its mutation, so it is not counted.
 */

import { ConvexError } from "convex/values";

import {
  MS_PER_DAY,
  MS_PER_HOUR,
  MS_PER_MINUTE,
  MS_PER_SECOND,
  RATE_LIMITED_CODE,
} from "../constants";
import { getAuthUser, getCallerRole, resolveUserId } from "./auth";
import type { MutationCtx } from "../_generated/server";

/** Calls allowed per window, and what the refusal says there was too much of. */
export const RATE_LIMITS = {
  // A dealer's 60 lots at up to 20 photos each, plus video and retakes, is
  // about 1,300 files, even if all go up within one hour.
  upload_url: { max: 1500, windowMs: MS_PER_HOUR, what: "uploads" },
  upload_register: { max: 1500, windowMs: MS_PER_HOUR, what: "uploads" },
  // The Sell wizard saves 800 ms after the last change, one save at a time:
  // 75 a minute at the very most.
  lot_edit: { max: 120, windowMs: MS_PER_MINUTE, what: "saves" },
  // 60 lots in a sitting, sent again after a withdrawal or a rejection.
  lot_submit: { max: 200, windowMs: MS_PER_HOUR, what: "lots sent" },
  lot_withdraw: { max: 200, windowMs: MS_PER_HOUR, what: "withdrawals" },
  // A seller holds 20 drafts at most; this clears them five times over.
  draft_delete: { max: 100, windowMs: MS_PER_HOUR, what: "deletions" },
  // Two taps a second for a whole minute.
  watch_toggle: {
    max: 120,
    windowMs: MS_PER_MINUTE,
    what: "watchlist changes",
  },
  // Three flags hide a lot, so this one is tight.
  lot_flag: { max: 20, windowMs: MS_PER_DAY, what: "reports" },
  // Seller details saves the profile and the address: 30 full saves.
  profile_edit: { max: 60, windowMs: MS_PER_HOUR, what: "profile changes" },
  // Each submission is logged and queued for review.
  registration_submit: { max: 10, windowMs: MS_PER_HOUR, what: "submissions" },
  // Four documents at most per registration, with room for retakes.
  document_upload: { max: 30, windowMs: MS_PER_HOUR, what: "uploads" },
  // Each request notifies every admin (cancel and ask again is a loop).
  deposit_refund: { max: 10, windowMs: MS_PER_DAY, what: "refund requests" },
} as const;

/** A limited action. */
export type RateLimitAction = keyof typeof RATE_LIMITS;

/**
 * "45 seconds", "12 minutes" or "3 hours", rounded up.
 *
 * @param ms - Time left
 * @returns The time in words
 */
function waitInWords(ms: number): string {
  const [size, unit] =
    ms <= MS_PER_MINUTE
      ? [MS_PER_SECOND, "second"]
      : ms <= MS_PER_HOUR
        ? [MS_PER_MINUTE, "minute"]
        : [MS_PER_HOUR, "hour"];
  const n = Math.max(1, Math.ceil(ms / size));
  return `${String(n)} ${unit}${n === 1 ? "" : "s"}`;
}

/**
 * The message of a limit refusal, for HTTP actions that answer with text. The
 * data can arrive as the object or as its JSON.
 *
 * @param error - What a mutation rejected with
 * @returns The message, or null for any other error
 */
export function rateLimitMessage(error: unknown): string | null {
  if (!(error instanceof ConvexError)) return null;
  let data: unknown = error.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data) as unknown;
    } catch {
      return null;
    }
  }
  if (typeof data !== "object" || data === null) return null;
  if (!("code" in data) || data.code !== RATE_LIMITED_CODE) return null;
  return "message" in data && typeof data.message === "string"
    ? data.message
    : null;
}

/**
 * Counts one call against a user's limit for an action.
 *
 * @param ctx - Mutation context
 * @param userId - The caller
 * @param action - The limited action
 * @throws ConvexError `{ code, message, retryAfterMs }` when the window is
 *   full and the caller is not an admin.
 */
export async function enforceRateLimit(
  ctx: MutationCtx,
  userId: string,
  action: RateLimitAction
): Promise<void> {
  const { max, windowMs, what } = RATE_LIMITS[action];
  const now = Date.now();
  const row = await ctx.db
    .query("rateLimits")
    .withIndex("by_userId_and_action", (q) =>
      q.eq("userId", userId).eq("action", action)
    )
    .unique();

  if (!row) {
    await ctx.db.insert("rateLimits", {
      userId,
      action,
      windowStart: now,
      count: 1,
    });
    return;
  }
  if (now - row.windowStart >= windowMs) {
    await ctx.db.patch("rateLimits", row._id, { windowStart: now, count: 1 });
    return;
  }
  if (row.count >= max) {
    // Looked up only here, so normal calls pay nothing for it.
    if ((await getCallerRole(ctx)) === "admin") return;
    const retryAfterMs = row.windowStart + windowMs - now;
    throw new ConvexError({
      code: RATE_LIMITED_CODE,
      message: `Too many ${what}. Try again in ${waitInWords(retryAfterMs)}.`,
      retryAfterMs,
    });
  }
  await ctx.db.patch("rateLimits", row._id, { count: row.count + 1 });
}

/**
 * Counts one call against the signed-in caller's limit. A signed-out caller is
 * passed through, so the mutation gives its usual error.
 *
 * @param ctx - Mutation context
 * @param action - The limited action
 */
export async function limitCaller(
  ctx: MutationCtx,
  action: RateLimitAction
): Promise<void> {
  const authUser = await getAuthUser(ctx);
  const userId = authUser ? resolveUserId(authUser) : null;
  if (userId) await enforceRateLimit(ctx, userId, action);
}

/**
 * {@link limitCaller} wrapped around a named mutation handler, so the handler
 * itself stays callable without a limit.
 *
 * @param action - The limited action
 * @param handler - The mutation handler
 * @returns The limited handler
 */
export function rateLimited<Args, Result>(
  action: RateLimitAction,
  handler: (ctx: MutationCtx, args: Args) => Promise<Result>
): (ctx: MutationCtx, args: Args) => Promise<Result> {
  return async (ctx, args) => {
    await limitCaller(ctx, action);
    return await handler(ctx, args);
  };
}
