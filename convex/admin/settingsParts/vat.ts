/** VAT rate setting handlers. */

import type { QueryCtx, MutationCtx } from "../../_generated/server";
import { requireAdmin } from "../../lib/auth";
import { logAudit } from "../../admin_utils";
import * as constants from "../../constants";

const VAT_RATE_KEY = "vat_rate_pct";

/**
 * Handler for the public getVatRate query.
 *
 * Returns the admin-configured VAT rate, or the default (15) when the setting
 * is unset, not a number or outside 0-100.
 *
 * @param ctx - Convex Query context
 * @returns The effective VAT rate as a percentage
 */
export async function getVatRateHandler(
  ctx: QueryCtx
): Promise<{ vatRatePct: number }> {
  const setting = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", VAT_RATE_KEY))
    .unique();
  const value = setting?.value;
  if (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100
  ) {
    return { vatRatePct: value };
  }
  return { vatRatePct: constants.DEFAULT_VAT_RATE_PCT };
}

/**
 * Handler for the admin updateVatRate mutation.
 *
 * @param ctx - Convex Mutation context
 * @param args - Mutation arguments
 * @param args.vatRatePct - New VAT rate, a finite number from 0 to 100
 * @returns Success object
 */
export async function updateVatRateHandler(
  ctx: MutationCtx,
  args: { vatRatePct: number }
): Promise<{ success: boolean }> {
  await requireAdmin(ctx);

  if (
    !Number.isFinite(args.vatRatePct) ||
    args.vatRatePct < 0 ||
    args.vatRatePct > 100
  ) {
    throw new Error("VAT rate must be a number between 0 and 100");
  }

  const existing = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", VAT_RATE_KEY))
    .unique();

  if (existing) {
    await ctx.db.patch("settings", existing._id, {
      value: args.vatRatePct,
      updatedAt: Date.now(),
    });
  } else {
    await ctx.db.insert("settings", {
      key: VAT_RATE_KEY,
      value: args.vatRatePct,
      description: "VAT rate (percent) shown in buyer fee estimates (0-100)",
      updatedAt: Date.now(),
    });
  }

  await logAudit(ctx, {
    action: "UPDATE_SETTING",
    targetId: "vat-rate",
    targetType: "setting",
    details: `Updated ${VAT_RATE_KEY} to ${String(args.vatRatePct)}`,
  });

  return { success: true };
}
