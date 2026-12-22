import type { MutationCtx } from "./_generated/server";

/**
 * Activity types recorded in the `userActivity` table. Keep in sync with the
 * `userActivity.type` validator in `convex/schema.ts`.
 */
export type ActivityType =
  | "account_created"
  | "verification_requested"
  | "verification_approved"
  | "verification_rejected"
  | "role_changed"
  | "listing_created"
  | "listing_sold"
  | "bid_placed"
  | "bid_won"
  | "payment_claimed";

/**
 * Insert a user activity feed entry. Must be called from within the same
 * mutation transaction as the event it records (same convention as `logAudit`
 * in `convex/admin_utils.ts`) — not via `ctx.runMutation` — so the entry is
 * written atomically with the change it describes.
 *
 * @param ctx - The mutation context of the calling mutation.
 * @param args - The activity entry to record.
 * @param args.userId - The user the activity belongs to.
 * @param args.type - One of the {@link ActivityType} literals.
 * @param args.description - Optional short, human-readable event description.
 * @param args.relatedId - Optional ID of the related resource (e.g. auctionId).
 */
export async function logActivity(
  ctx: MutationCtx,
  args: {
    userId: string;
    type: ActivityType;
    description?: string;
    relatedId?: string;
  }
): Promise<void> {
  await ctx.db.insert("userActivity", { ...args, createdAt: Date.now() });
}
