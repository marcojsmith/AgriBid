/** Admin system and performance configuration handlers. */

import type { QueryCtx, MutationCtx } from "../../_generated/server";
import { requireAdmin } from "../../lib/auth";
import { logAudit } from "../../admin_utils";
import * as constants from "../../constants";
import { getGitHubConfig } from "./github";
import { getSetting } from "./read";

/**
 * Handler for getSystemConfig.
 *
 * @param ctx - Convex Query context
 * @returns Full system configuration
 */
export async function getSystemConfigHandler(ctx: QueryCtx) {
  await requireAdmin(ctx);

  const dbSettings = await ctx.db.query("settings").collect();
  const githubConfig = await getGitHubConfig(ctx);

  const sensitiveKeys = ["github_api_token"];
  const filteredDbSettings = dbSettings.map((setting) => {
    if (sensitiveKeys.includes(setting.key)) {
      return { ...setting, value: "***REDACTED***" as const };
    }
    return setting;
  });

  const [
    defaultLimit,
    maxResultsCap,
    equipmentMetadataLimit,
    bidHistoryLimit,
    demoModeEnabled,
    heartbeatIntervalMs,
  ] = await Promise.all([
    getSetting(
      ctx,
      "pagination_default_limit",
      constants.PAGINATION_DEFAULT_LIMIT
    ),
    getSetting(ctx, "max_results_cap", constants.MAX_RESULTS_CAP),
    getSetting(
      ctx,
      "equipment_metadata_limit",
      constants.EQUIPMENT_METADATA_LIMIT
    ),
    getSetting(ctx, "bid_history_limit", constants.BID_HISTORY_LIMIT),
    getSetting(ctx, "demo_mode_enabled", constants.DEMO_MODE_ENABLED_DEFAULT),
    getSetting(
      ctx,
      "presence_heartbeat_interval_ms",
      constants.PRESENCE_HEARTBEAT_INTERVAL_MS_DEFAULT
    ),
  ]);

  return {
    pagination: {
      defaultLimit: {
        current: defaultLimit,
        default: constants.PAGINATION_DEFAULT_LIMIT,
        key: "pagination_default_limit",
      },
      maxResultsCap: {
        current: maxResultsCap,
        default: constants.MAX_RESULTS_CAP,
        key: "max_results_cap",
      },
      equipmentMetadataLimit: {
        current: equipmentMetadataLimit,
        default: constants.EQUIPMENT_METADATA_LIMIT,
        key: "equipment_metadata_limit",
      },
      bidHistoryLimit: {
        current: bidHistoryLimit,
        default: constants.BID_HISTORY_LIMIT,
        key: "bid_history_limit",
      },
    },
    performance: {
      demoModeEnabled: {
        current: demoModeEnabled,
        default: constants.DEMO_MODE_ENABLED_DEFAULT,
        key: "demo_mode_enabled",
      },
      heartbeatIntervalMs: {
        current: heartbeatIntervalMs,
        default: constants.PRESENCE_HEARTBEAT_INTERVAL_MS_DEFAULT,
        key: "presence_heartbeat_interval_ms",
      },
    },
    dbSettings: filteredDbSettings,
    githubConfig: {
      enabled: githubConfig.enabled,
      tokenMasked: githubConfig.token
        ? `****${githubConfig.token.slice(-4)}`
        : "",
      repoOwner: githubConfig.repoOwner,
      repoName: githubConfig.repoName,
      labels: githubConfig.labels ?? "bug,auto-reported",
    },
  };
}

/**
 * Handler for updateSystemConfig.
 *
 * @param ctx - Convex Mutation context
 * @param args - Key, value, and optional description
 * @param args.key - The unique identifier/key of the setting to update
 * @param args.value - The new value for the setting
 * @param args.description - Optional documentation for what this setting controls
 * @returns Success object
 */
export async function updateSystemConfigHandler(
  ctx: MutationCtx,
  args: {
    key: string;
    value: string | number | boolean;
    description?: string;
  }
) {
  await requireAdmin(ctx);

  if (args.key.startsWith("github_")) {
    throw new Error(
      "Use updateGitHubErrorReportingConfig for GitHub error-reporting settings"
    );
  }

  const allowedKeys: Record<string, "string" | "number" | "boolean"> = {
    pagination_default_limit: "number",
    max_results_cap: "number",
    equipment_metadata_limit: "number",
    bid_history_limit: "number",
    demo_mode_enabled: "boolean",
    presence_heartbeat_interval_ms: "number",
  };

  if (!(args.key in allowedKeys)) {
    throw new Error(`Invalid setting key: ${args.key}`);
  }

  const expectedType = allowedKeys[args.key];
  if (typeof args.value !== expectedType) {
    throw new Error(
      `Invalid type for setting ${args.key}: expected ${expectedType}`
    );
  }

  // Numeric domain validation for limits
  if (expectedType === "number") {
    const val = args.value as number;
    if (!Number.isInteger(val) || val <= 0) {
      throw new Error(`Setting ${args.key} must be a positive integer`);
    }
    if (args.key === "presence_heartbeat_interval_ms") {
      if (val < constants.PRESENCE_HEARTBEAT_INTERVAL_MS_MIN) {
        throw new Error(
          `Setting ${args.key} cannot be below ${String(
            constants.PRESENCE_HEARTBEAT_INTERVAL_MS_MIN
          )}`
        );
      }
      if (val > constants.PRESENCE_HEARTBEAT_INTERVAL_MS_MAX) {
        throw new Error(
          `Setting ${args.key} cannot exceed ${String(
            constants.PRESENCE_HEARTBEAT_INTERVAL_MS_MAX
          )}`
        );
      }
    } else if (val > 5000) {
      throw new Error(`Setting ${args.key} cannot exceed 5000`);
    }
  }

  const finalValue: string | number | boolean = args.value;

  const existing = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", args.key))
    .unique();

  if (existing) {
    await ctx.db.patch("settings", existing._id, {
      value: finalValue,
      description: args.description ?? existing.description,
      updatedAt: Date.now(),
    });
  } else {
    await ctx.db.insert("settings", {
      key: args.key,
      value: finalValue,
      description: args.description,
      updatedAt: Date.now(),
    });
  }

  const sensitiveKeyPattern = /token|secret|password/i;
  const maskedValue = sensitiveKeyPattern.test(args.key)
    ? "***"
    : String(args.value);

  await logAudit(ctx, {
    action: "UPDATE_SETTING",
    targetId: args.key,
    targetType: "setting",
    details: `Updated ${args.key} to ${maskedValue}`,
  });

  return { success: true };
}

/**
 * Handler for updatePerformanceConfig.
 *
 * Atomically writes both performance/demo settings in a single Convex
 * transaction so the page can never persist a partial save.
 *
 * @param ctx - Convex Mutation context
 * @param args - Performance settings to write
 * @param args.demoModeEnabled - Whether demo mode is enabled
 * @param args.heartbeatIntervalMs - Presence heartbeat interval in ms (15000-300000)
 * @returns Success object
 */
export async function updatePerformanceConfigHandler(
  ctx: MutationCtx,
  args: {
    demoModeEnabled: boolean;
    heartbeatIntervalMs: number;
  }
): Promise<{ success: boolean }> {
  await requireAdmin(ctx);

  if (
    !Number.isInteger(args.heartbeatIntervalMs) ||
    args.heartbeatIntervalMs < constants.PRESENCE_HEARTBEAT_INTERVAL_MS_MIN ||
    args.heartbeatIntervalMs > constants.PRESENCE_HEARTBEAT_INTERVAL_MS_MAX
  ) {
    throw new Error(
      `Presence heartbeat interval must be between ${String(
        constants.PRESENCE_HEARTBEAT_INTERVAL_MS_MIN
      )} and ${String(constants.PRESENCE_HEARTBEAT_INTERVAL_MS_MAX)} ms`
    );
  }

  const settingsToUpdate: {
    key: string;
    value: string | number | boolean;
    description: string;
  }[] = [
    {
      key: "demo_mode_enabled",
      value: args.demoModeEnabled,
      description:
        "Reduce background activity during demos and low-traffic periods",
    },
    {
      key: "presence_heartbeat_interval_ms",
      value: args.heartbeatIntervalMs,
      description:
        "Interval in ms between presence heartbeats sent by signed-in clients (15000-300000)",
    },
  ];

  for (const setting of settingsToUpdate) {
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", setting.key))
      .unique();

    if (existing) {
      await ctx.db.patch("settings", existing._id, {
        value: setting.value,
        description: setting.description,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("settings", {
        key: setting.key,
        value: setting.value,
        description: setting.description,
        updatedAt: Date.now(),
      });
    }
  }

  await logAudit(ctx, {
    action: "UPDATE_SETTING",
    targetId: "performance-config",
    targetType: "setting",
    details: `Updated performance config: demo_mode_enabled=${String(
      args.demoModeEnabled
    )}, presence_heartbeat_interval_ms=${String(args.heartbeatIntervalMs)}`,
  });

  return { success: true };
}
