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
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/** Calls allowed per window, and what the refusal says there was too much of. */
export const RATE_LIMITS = {
  // A dealer's 60 lots at up to 20 photos each, plus video and retakes, is
  // about 1,300 uploads, even if all go up within one hour. A photo is four
  // files: the original and its three small versions.
  upload_url: { max: 6000, windowMs: MS_PER_HOUR, what: "uploads" },
  upload_register: { max: 6000, windowMs: MS_PER_HOUR, what: "uploads" },
  // One per photo, recording its small versions.
  upload_sizes: { max: 1500, windowMs: MS_PER_HOUR, what: "uploads" },
  // The Sell wizard saves 800 ms after the last change, one save at a time:
  // 75 a minute at the very most.
  lot_edit: { max: 120, windowMs: MS_PER_MINUTE, what: "saves" },
  // Each send notifies every admin, so this is counted over a day: three
  // sittings of 60 lots, with some sent again.
  lot_submit: { max: 200, windowMs: MS_PER_DAY, what: "lots sent" },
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
  // Each new About text notifies every admin.
  bio_review: { max: 10, windowMs: MS_PER_DAY, what: "About text changes" },
  // Each submission is logged and queued for review.
  registration_submit: { max: 10, windowMs: MS_PER_HOUR, what: "submissions" },
  // One per visit to the registration start from a lot.
  registration_lot: { max: 120, windowMs: MS_PER_HOUR, what: "visits" },
  // Four documents at most per registration, with room for retakes.
  document_upload: { max: 30, windowMs: MS_PER_HOUR, what: "uploads" },
  // Saving, renaming, switching alerts and deleting a saved search.
  saved_search_edit: {
    max: 60,
    windowMs: MS_PER_HOUR,
    what: "saved search changes",
  },
  // Each request notifies every admin (cancel and ask again is a loop).
  deposit_refund: { max: 10, windowMs: MS_PER_DAY, what: "refund requests" },
  // Per API key, not per user (ADR 0053).
  public_api: { max: 120, windowMs: MS_PER_MINUTE, what: "API requests" },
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
 * A user's window row for an action.
 *
 * @param ctx - Query or mutation context
 * @param userId - The caller
 * @param action - The limited action
 * @returns The row, or null before the first call
 */
async function windowRow(
  ctx: QueryCtx,
  userId: string,
  action: RateLimitAction
): Promise<Doc<"rateLimits"> | null> {
  return await ctx.db
    .query("rateLimits")
    .withIndex("by_userId_and_action", (q) =>
      q.eq("userId", userId).eq("action", action)
    )
    .unique();
}

/**
 * What a full window is refused with.
 *
 * @param row - The window row
 * @param action - The limited action
 * @param now - Current time in ms
 * @returns The refusal, or null while another call is allowed
 */
function refusalFor(
  row: Doc<"rateLimits"> | null,
  action: RateLimitAction,
  now: number
): { message: string; retryAfterMs: number } | null {
  const { max, windowMs, what } = RATE_LIMITS[action];
  if (!row || now - row.windowStart >= windowMs || row.count < max) return null;
  const retryAfterMs = row.windowStart + windowMs - now;
  return {
    message: `Too many ${what}. Try again in ${waitInWords(retryAfterMs)}.`,
    retryAfterMs,
  };
}

/**
 * Looks without counting, for work that is costly before its mutation runs
 * (the document upload).
 *
 * @param ctx - Query context
 * @param userId - The caller
 * @param action - The limited action
 * @returns Why the next call would be refused, or null
 */
export async function peekRateLimit(
  ctx: QueryCtx,
  userId: string,
  action: RateLimitAction
): Promise<string | null> {
  const row = await windowRow(ctx, userId, action);
  const refusal = refusalFor(row, action, Date.now());
  if (!refusal || (await getCallerRole(ctx)) === "admin") return null;
  return refusal.message;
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
  const { windowMs } = RATE_LIMITS[action];
  const now = Date.now();
  const row = await windowRow(ctx, userId, action);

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
  const refusal = refusalFor(row, action, now);
  if (refusal) {
    // Looked up only here, so normal calls pay nothing for it.
    if ((await getCallerRole(ctx)) === "admin") return;
    throw new ConvexError({ code: RATE_LIMITED_CODE, ...refusal });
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
