/** GitHub error-reporting configuration: reads, and the admin update that encrypts the token. */

import type { QueryCtx, MutationCtx } from "../../_generated/server";
import { requireAdmin } from "../../lib/auth";
import { logAudit, decryptPII, encryptPII } from "../../admin_utils";

interface GitHubConfig {
  enabled: boolean;
  token: string | null;
  repoOwner: string | null;
  repoName: string | null;
  labels: string | null;
}

/**
 * Fetch GitHub configuration for error reporting.
 *
 * @param ctx - Convex Query context
 * @returns GitHub config object with enabled flag and settings (token is decrypted if present)
 */
export async function getGitHubConfig(ctx: QueryCtx): Promise<GitHubConfig> {
  const [
    enabledSetting,
    tokenSetting,
    repoOwnerSetting,
    repoNameSetting,
    labelsSetting,
  ] = await Promise.all([
    ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "github_error_reporting_enabled"))
      .unique(),
    ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "github_api_token"))
      .unique(),
    ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "github_repo_owner"))
      .unique(),
    ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "github_repo_name"))
      .unique(),
    ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "github_error_labels"))
      .unique(),
  ]);

  const enabled = enabledSetting?.value === true;

  let decryptedToken: string | null = null;
  if (tokenSetting?.value && typeof tokenSetting.value === "string") {
    try {
      const decrypted = await decryptPII(tokenSetting.value);
      decryptedToken = decrypted ?? null;
    } catch {
      console.warn("Failed to decrypt GitHub API token");
    }
  }

  return {
    enabled,
    token: decryptedToken,
    repoOwner:
      typeof repoOwnerSetting?.value === "string"
        ? repoOwnerSetting.value
        : null,
    repoName:
      typeof repoNameSetting?.value === "string" ? repoNameSetting.value : null,
    labels:
      typeof labelsSetting?.value === "string"
        ? labelsSetting.value
        : "bug,auto-reported",
  };
}

/**
 * Check if GitHub error reporting is enabled.
 *
 * @param ctx - Convex Query context
 * @returns True if enabled, false otherwise
 */
export async function isGitHubReportingEnabled(
  ctx: QueryCtx
): Promise<boolean> {
  const config = await getGitHubConfig(ctx);
  return (
    config.enabled &&
    config.token !== null &&
    config.repoOwner !== null &&
    config.repoName !== null
  );
}

// Type alias (not interface): Convex derives the mutation's FunctionReference
// args type from this handler args type — interfaces break that inference.
type GitHubErrorReportingConfig = {
  enabled: boolean;
  token?: string;
  repoOwner: string;
  repoName: string;
  labels: string;
};

/**
 * Updates the GitHub error reporting configuration.
 *
 * @param ctx - The mutation context.
 * @param args - The configuration arguments.
 * @returns An object indicating success.
 */
export async function updateGitHubErrorReportingConfigHandler(
  ctx: MutationCtx,
  args: GitHubErrorReportingConfig
): Promise<{ success: boolean }> {
  await requireAdmin(ctx);

  const repoOwner = args.repoOwner.trim();
  const repoName = args.repoName.trim();

  // If enabling, validate that we have all required fields
  if (args.enabled) {
    if (!repoOwner || !repoName) {
      throw new Error(
        "Repository owner and name are required when enabling GitHub error reporting"
      );
    }

    // Check if a new token is provided
    const hasNewToken =
      args.token && !args.token.startsWith("****") && args.token.trim() !== "";

    if (!hasNewToken) {
      // No new token, check if we have an existing stored token
      const existingTokenSetting = await ctx.db
        .query("settings")
        .withIndex("by_key", (q) => q.eq("key", "github_api_token"))
        .unique();

      if (!existingTokenSetting?.value) {
        throw new Error(
          "GitHub API token is required when enabling error reporting"
        );
      }
    }
  }

  const settingsToUpdate: {
    key: string;
    value: string | boolean;
  }[] = [
    { key: "github_error_reporting_enabled", value: args.enabled },
    { key: "github_repo_owner", value: repoOwner },
    { key: "github_repo_name", value: repoName },
    { key: "github_error_labels", value: args.labels.trim() },
  ];

  if (
    args.token &&
    !args.token.startsWith("****") &&
    args.token.trim() !== ""
  ) {
    const encrypted = await encryptPII(args.token);
    if (!encrypted) {
      throw new Error("Failed to encrypt GitHub token. Operation aborted.");
    }
    settingsToUpdate.push({ key: "github_api_token", value: encrypted });
  }

  for (const setting of settingsToUpdate) {
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", setting.key))
      .unique();

    if (existing) {
      await ctx.db.patch("settings", existing._id, {
        value: setting.value,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("settings", {
        key: setting.key,
        value: setting.value,
        description: "",
        updatedAt: Date.now(),
      });
    }
  }

  await logAudit(ctx, {
    action: "UPDATE_GITHUB_ERROR_REPORTING_CONFIG",
    targetId: "github-error-reporting",
    targetType: "settings",
    details: `Updated GitHub error reporting config: enabled=${String(args.enabled)}, repo=${args.repoOwner}/${args.repoName}`,
  });

  return { success: true };
}
