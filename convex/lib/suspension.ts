/**
 * Account suspension. An admin suspends an account with a reason; a suspended
 * account cannot bid, arm a proxy or send a lot for approval. Bids, wins,
 * payments, collection, deposit refunds and Help are not affected (ADR 0030).
 */

import { ConvexError } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** Longest accepted reason for suspending or restoring an account. */
export const MAX_SUSPENSION_REASON_LENGTH = 500;

/** Shown when a suspended account tries to bid or set a maximum bid. */
export const SUSPENDED_BID_MESSAGE =
  "Your account is suspended. You can't bid. Contact us through Help.";

/** Shown when a suspended account tries to send a lot for approval. */
export const SUSPENDED_SUBMIT_MESSAGE =
  "Your account is suspended. You can't send lots for approval. Contact us through Help.";

/**
 * Whether the account is suspended.
 *
 * @param profile - The user's profile
 * @returns True while a suspension is in place
 */
export function isSuspended(
  profile: Pick<Doc<"profiles">, "suspendedAt">
): boolean {
  return profile.suspendedAt !== undefined;
}

/**
 * Refuses a lot submission from a suspended account.
 *
 * @param ctx - Query or mutation context
 * @param userId - The seller sending the lot
 * @throws ConvexError when the seller's account is suspended
 */
export async function assertMaySendLots(
  ctx: QueryCtx,
  userId: string
): Promise<void> {
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  if (profile && isSuspended(profile)) {
    throw new ConvexError(SUSPENDED_SUBMIT_MESSAGE);
  }
}
