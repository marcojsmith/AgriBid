/** Typed reads of stored system settings. */

import type { QueryCtx } from "../../_generated/server";

interface SettingsSchema {
  pagination_default_limit: number;
  max_results_cap: number;
  equipment_metadata_limit: number;
  bid_history_limit: number;
  demo_mode_enabled: boolean;
  presence_heartbeat_interval_ms: number;
  github_error_reporting_enabled: boolean;
  github_api_token: string;
  github_repo_owner: string;
  github_repo_name: string;
  github_error_labels: string;
}

type SettingsKey = keyof SettingsSchema;

/**
 * Fetch a specific system setting by key.
 *
 * Falls back to hardcoded constants if the setting is not found in the database.
 * @param ctx - Convex Query context
 * @param key - The unique identifier/key of the setting to retrieve
 * @param defaultValue - Fallback value to return if the setting is missing or invalid
 * @returns The resolved setting value or the provided default.
 */
export async function getSetting<K extends SettingsKey>(
  ctx: QueryCtx,
  key: K,
  defaultValue: SettingsSchema[K]
): Promise<SettingsSchema[K]> {
  const setting = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", key as string))
    .unique();

  if (setting) {
    // Validate type compatibility before returning
    if (typeof setting.value === typeof defaultValue) {
      return setting.value as SettingsSchema[K];
    }
    console.warn(
      `System setting type mismatch for "${key}": expected ${typeof defaultValue}, got ${typeof setting.value}. Using default.`
    );
  }

  return defaultValue;
}
