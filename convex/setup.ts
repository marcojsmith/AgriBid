/**
 * Operator-only setup steps, run from the CLI. None of these are public.
 */

import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import { logAudit, updateCounter } from "./admin_utils";
import { isSuspended } from "./lib/suspension";

/**
 * Makes one existing account a verified admin. This is how a deployment gets its
 * first admin; after that, admins promote others in the app. Sign in to the app
 * once first, so the profile exists, then run:
 *
 * `bunx convex run setup:makeAdmin '{"email":"you@example.com"}'`
 *
 * The e-mail must belong to exactly one profile. Running it again changes
 * nothing.
 */
export const makeAdmin = internalMutation({
  args: { email: v.string() },
  returns: v.object({ userId: v.string(), changed: v.boolean() }),
  handler: async (ctx, args) => {
    const matches = await ctx.db
      .query("profiles")
      .filter((q) => q.eq(q.field("email"), args.email))
      .take(2);

    const [profile] = matches;
    if (!profile) {
      throw new Error("No profile has that e-mail. Sign in to the app first.");
    }
    if (matches.length > 1) {
      throw new Error("More than one profile has that e-mail.");
    }
    if (isSuspended(profile)) {
      throw new Error("Restore this account before promoting it.");
    }
    if (profile.role === "admin" && profile.isVerified) {
      return { userId: profile.userId, changed: false };
    }

    await ctx.db.patch("profiles", profile._id, {
      role: "admin",
      isVerified: true,
      updatedAt: Date.now(),
    });
    if (!profile.isVerified) {
      await updateCounter(ctx, "profiles", "verified", 1);
    }

    await logAudit(ctx, {
      action: "promote_to_admin",
      targetId: profile._id,
      targetType: "user_profile",
      details: JSON.stringify({
        previousRole: profile.role,
        newRole: "admin",
        userId: profile.userId,
        email: args.email.replace(/^(.{1,2})[^@]*(@.*)$/, "$1***$2"),
      }),
      system: true,
    });

    return { userId: profile.userId, changed: true };
  },
});
