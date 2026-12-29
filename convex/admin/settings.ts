/**
 * Platform settings functions.
 *
 * Registers every settings query and mutation, so their paths stay under
 * admin/settings. The logic lives in ./settingsParts.
 */

import { v } from "convex/values";

import { mutation, query } from "../_generated/server";
import {
  getBusinessInfoHandler,
  updateBusinessInfoHandler,
} from "./settingsParts/business";
import { updateGitHubErrorReportingConfigHandler } from "./settingsParts/github";
import {
  getSeoSettingsHandler,
  updateSeoSettingsHandler,
} from "./settingsParts/seo";
import {
  getSystemConfigHandler,
  updatePerformanceConfigHandler,
  updateSystemConfigHandler,
} from "./settingsParts/systemConfig";
import { getVatRateHandler, updateVatRateHandler } from "./settingsParts/vat";

export { getSetting } from "./settingsParts/read";
export {
  getGitHubConfig,
  isGitHubReportingEnabled,
} from "./settingsParts/github";
export {
  getBusinessInfoHandler,
  updateBusinessInfoHandler,
  getSystemConfigHandler,
  updatePerformanceConfigHandler,
  updateSystemConfigHandler,
  updateGitHubErrorReportingConfigHandler,
  getVatRateHandler,
  updateVatRateHandler,
};

/**
 * Query all system settings.
 *
 * Returns both database-stored settings and hardcoded defaults for comparison.
 * Only accessible to admin users.
 */
export const getSystemConfig = query({
  args: {},
  returns: v.object({
    pagination: v.object({
      defaultLimit: v.object({
        current: v.number(),
        default: v.number(),
        key: v.string(),
      }),
      maxResultsCap: v.object({
        current: v.number(),
        default: v.number(),
        key: v.string(),
      }),
      equipmentMetadataLimit: v.object({
        current: v.number(),
        default: v.number(),
        key: v.string(),
      }),
      bidHistoryLimit: v.object({
        current: v.number(),
        default: v.number(),
        key: v.string(),
      }),
    }),
    performance: v.object({
      demoModeEnabled: v.object({
        current: v.boolean(),
        default: v.boolean(),
        key: v.string(),
      }),
      heartbeatIntervalMs: v.object({
        current: v.number(),
        default: v.number(),
        key: v.string(),
      }),
    }),
    dbSettings: v.array(
      v.object({
        _id: v.id("settings"),
        _creationTime: v.number(),
        key: v.string(),
        value: v.union(v.string(), v.number(), v.boolean()),
        description: v.optional(v.string()),
        updatedAt: v.number(),
      })
    ),
    githubConfig: v.object({
      enabled: v.boolean(),
      tokenMasked: v.string(),
      repoOwner: v.union(v.string(), v.null()),
      repoName: v.union(v.string(), v.null()),
      labels: v.union(v.string(), v.null()),
    }),
  }),
  handler: getSystemConfigHandler,
});

/**
 * Update or create a system setting.
 *
 * Logs the action for audit.
 * Only accessible to admin users.
 */
export const updateSystemConfig = mutation({
  args: {
    key: v.string(),
    value: v.union(v.string(), v.number(), v.boolean()),
    description: v.optional(v.string()),
  },
  handler: updateSystemConfigHandler,
});

/**
 * Update both performance/demo settings atomically.
 *
 * Writes demo_mode_enabled and presence_heartbeat_interval_ms in a single
 * transaction. Only accessible to admin users.
 */
export const updatePerformanceConfig = mutation({
  args: {
    demoModeEnabled: v.boolean(),
    heartbeatIntervalMs: v.number(),
  },
  returns: v.object({ success: v.boolean() }),
  handler: updatePerformanceConfigHandler,
});

/**
 * Update GitHub error reporting configuration atomically.
 *
 * Updates all GitHub-related settings in a single transaction.
 * Only accessible to admin users.
 */
export const updateGitHubErrorReportingConfig = mutation({
  args: {
    enabled: v.boolean(),
    token: v.optional(v.string()),
    repoOwner: v.string(),
    repoName: v.string(),
    labels: v.string(),
  },
  handler: updateGitHubErrorReportingConfigHandler,
});

/**
 * Public query: the effective VAT rate used for fee estimates.
 *
 * Intentionally unauthenticated. The rate is public information and returns
 * nothing but the number.
 */
export const getVatRate = query({
  args: {},
  returns: v.object({ vatRatePct: v.number() }),
  handler: getVatRateHandler,
});

/**
 * Admin-only: set the VAT rate (percent, 0-100).
 */
export const updateVatRate = mutation({
  args: { vatRatePct: v.number() },
  returns: v.object({ success: v.boolean() }),
  handler: updateVatRateHandler,
});

/**
 * Query SEO and analytics settings.
 *
 * Public query — Layout reads these for all visitors to inject GA4/GSC/Bing scripts.
 * Returns null for each key when not configured.
 */
export const getSeoSettings = query({
  args: {},
  returns: v.object({
    ga4MeasurementId: v.union(v.string(), v.null()),
    searchConsoleVerification: v.union(v.string(), v.null()),
    bingVerification: v.union(v.string(), v.null()),
  }),
  handler: getSeoSettingsHandler,
});

/**
 * Update SEO and analytics settings.
 *
 * Upserts each provided key into the settings table.
 * Passing an empty string clears the value (treated as "not set" by getSeoSettings).
 * Only accessible to admin users.
 */
export const updateSeoSettings = mutation({
  args: {
    ga4MeasurementId: v.optional(v.string()),
    searchConsoleVerification: v.optional(v.string()),
    bingVerification: v.optional(v.string()),
  },
  returns: v.object({ success: v.boolean() }),
  handler: updateSeoSettingsHandler,
});

export const getBusinessInfo = query({
  args: {},
  returns: v.object({
    businessName: v.union(v.string(), v.null()),
    businessDescription: v.union(v.string(), v.null()),
    streetAddress: v.union(v.string(), v.null()),
    addressLocality: v.union(v.string(), v.null()),
    addressCountry: v.union(v.string(), v.null()),
    postalCode: v.union(v.string(), v.null()),
    telephone: v.union(v.string(), v.null()),
    email: v.union(v.string(), v.null()),
    website: v.union(v.string(), v.null()),
    logoUrl: v.union(v.string(), v.null()),
    sameAs: v.union(v.array(v.string()), v.null()),
    registrationNo: v.union(v.string(), v.null()),
    vatNo: v.union(v.string(), v.null()),
    whatsapp: v.union(v.string(), v.null()),
    legalName: v.union(v.string(), v.null()),
  }),
  handler: getBusinessInfoHandler,
});

export const updateBusinessInfo = mutation({
  args: {
    businessName: v.optional(v.string()),
    businessDescription: v.optional(v.string()),
    streetAddress: v.optional(v.string()),
    addressLocality: v.optional(v.string()),
    addressCountry: v.optional(v.string()),
    postalCode: v.optional(v.string()),
    telephone: v.optional(v.string()),
    email: v.optional(v.string()),
    website: v.optional(v.string()),
    logoUrl: v.optional(v.string()),
    sameAs: v.optional(v.array(v.string())),
    registrationNo: v.optional(v.string()),
    vatNo: v.optional(v.string()),
    whatsapp: v.optional(v.string()),
    legalName: v.optional(v.string()),
  },
  returns: v.object({ success: v.boolean() }),
  handler: updateBusinessInfoHandler,
});
