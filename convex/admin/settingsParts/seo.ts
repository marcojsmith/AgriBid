/** SEO and analytics setting handlers. */

import type { QueryCtx, MutationCtx } from "../../_generated/server";
import { requireAdmin } from "../../lib/auth";
import { logAudit } from "../../admin_utils";

const SEO_KEYS = {
  ga4MeasurementId: "seo.ga4MeasurementId",
  searchConsoleVerification: "seo.searchConsoleVerification",
  bingVerification: "seo.bingVerification",
} as const;

/**
 * Handler for getSeoSettings.
 *
 * @param ctx - Convex Query context
 * @returns The configured SEO values, or null for each unset key
 */
export async function getSeoSettingsHandler(ctx: QueryCtx) {
  const [ga4, gsc, bing] = await Promise.all([
    ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", SEO_KEYS.ga4MeasurementId))
      .unique(),
    ctx.db
      .query("settings")
      .withIndex("by_key", (q) =>
        q.eq("key", SEO_KEYS.searchConsoleVerification)
      )
      .unique(),
    ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", SEO_KEYS.bingVerification))
      .unique(),
  ]);

  return {
    ga4MeasurementId: ga4 && typeof ga4.value === "string" ? ga4.value : null,
    searchConsoleVerification:
      gsc && typeof gsc.value === "string" ? gsc.value : null,
    bingVerification:
      bing && typeof bing.value === "string" ? bing.value : null,
  };
}

/**
 * Handler for updateSeoSettings.
 *
 * @param ctx - Convex Mutation context
 * @param args - SEO fields to update
 * @param args.ga4MeasurementId - Google Analytics 4 Measurement ID
 * @param args.searchConsoleVerification - Search Console verification token
 * @param args.bingVerification - Bing verification meta content
 * @returns Success object
 */
export async function updateSeoSettingsHandler(
  ctx: MutationCtx,
  args: {
    ga4MeasurementId?: string;
    searchConsoleVerification?: string;
    bingVerification?: string;
  }
) {
  await requireAdmin(ctx);

  const updates: { key: string; value: string; description: string }[] = [];

  if (args.ga4MeasurementId !== undefined) {
    updates.push({
      key: SEO_KEYS.ga4MeasurementId,
      value: args.ga4MeasurementId,
      description: "Google Analytics 4 Measurement ID (e.g. G-XXXXXXXXXX)",
    });
  }
  if (args.searchConsoleVerification !== undefined) {
    updates.push({
      key: SEO_KEYS.searchConsoleVerification,
      value: args.searchConsoleVerification,
      description: "Google Search Console HTML-tag verification token",
    });
  }
  if (args.bingVerification !== undefined) {
    updates.push({
      key: SEO_KEYS.bingVerification,
      value: args.bingVerification,
      description: "Bing Webmaster Tools verification meta content",
    });
  }

  if (updates.length === 0) return { success: true };

  for (const update of updates) {
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", update.key))
      .unique();

    if (existing) {
      await ctx.db.patch("settings", existing._id, {
        value: update.value,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("settings", {
        key: update.key,
        value: update.value,
        description: update.description,
        updatedAt: Date.now(),
      });
    }
  }

  await logAudit(ctx, {
    action: "UPDATE_SETTING",
    targetId: "seo-settings",
    targetType: "setting",
    details: `Updated SEO settings: ${updates.map((u) => u.key).join(", ")}`,
  });

  return { success: true };
}
