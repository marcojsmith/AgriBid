/**
 * Admin: suspend an account and restore it. Both need a reason and write an
 * audit entry; neither touches bids, lots, payments or deposits.
 */

import { ConvexError, v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { mutation, type MutationCtx } from "../_generated/server";
import { logAudit } from "../admin_utils";
import { requireAdmin, resolveUserId } from "../lib/auth";
import { isSuspended, MAX_SUSPENSION_REASON_LENGTH } from "../lib/suspension";

/**
 * Trims and checks the reason an admin typed.
 *
 * @param reason - Raw input
 * @returns The trimmed reason
 * @throws ConvexError when empty or too long
 */
function cleanReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed === "") throw new ConvexError("Give a reason.");
  if (trimmed.length > MAX_SUSPENSION_REASON_LENGTH) {
    throw new ConvexError(
      `The reason must be at most ${String(MAX_SUSPENSION_REASON_LENGTH)} characters.`
    );
  }
  return trimmed;
}

/**
 * Loads the account being acted on.
 *
 * @param ctx - Mutation context
 * @param userId - The user
 * @returns The profile
 * @throws ConvexError when there is no such user
 */
async function requireTarget(
  ctx: MutationCtx,
  userId: string
): Promise<Doc<"profiles">> {
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  if (!profile) throw new ConvexError("User not found");
  return profile;
}

/**
 * Suspends an account. Admin accounts (and so the caller's own) are refused,
 * so an admin can never lock out another admin.
 */
export const suspendUser = mutation({
  args: { userId: v.string(), reason: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const adminId = resolveUserId(admin) ?? admin._id;
    if (args.userId === adminId) {
      throw new ConvexError("You can't suspend your own account.");
    }
    const profile = await requireTarget(ctx, args.userId);
    if (profile.role === "admin") {
      throw new ConvexError("Admin accounts can't be suspended.");
    }
    if (isSuspended(profile)) {
      throw new ConvexError("This account is already suspended.");
    }
    const reason = cleanReason(args.reason);

    const now = Date.now();
    await ctx.db.patch("profiles", profile._id, {
      suspendedAt: now,
      suspendedBy: adminId,
      suspensionReason: reason,
      updatedAt: now,
    });
    await logAudit(ctx, {
      action: "SUSPEND_USER",
      targetId: args.userId,
      targetType: "user",
      details: reason,
    });
    return null;
  },
});

/** Restores a suspended account. */
export const restoreUser = mutation({
  args: { userId: v.string(), reason: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const profile = await requireTarget(ctx, args.userId);
    if (!isSuspended(profile)) {
      throw new ConvexError("This account is not suspended.");
    }
    const reason = cleanReason(args.reason);

    await ctx.db.patch("profiles", profile._id, {
      suspendedAt: undefined,
      suspendedBy: undefined,
      suspensionReason: undefined,
      updatedAt: Date.now(),
    });
    await logAudit(ctx, {
      action: "RESTORE_USER",
      targetId: args.userId,
      targetType: "user",
      details: reason,
    });
    return null;
  },
});
