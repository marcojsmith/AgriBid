import { v } from "convex/values";

import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { logAudit } from "./admin_utils";
import { findDueLots } from "./auctions/internal";
import { CRON_JOBS, cronSettingKey, findCronJob } from "./cronRegistry";
import type { CronJobKey } from "./cronRegistry";
import { requireAdmin } from "./lib/auth";
import {
  jobState,
  markJobEnabled,
  recordJobResult,
  runTracked,
} from "./lib/jobHealth";
import { runOrphanSweep } from "./storageCleanup";

/** A lot is only called overdue once the settle job has had a few runs. */
const OVERDUE_GRACE_MS = 5 * 60_000;
/** The most overdue lots and published sales the health check reads. */
const OVERDUE_LOT_CAP = 100;
const OVERDUE_SALE_CAP = 100;

/**
 * Resolve whether a background job is enabled.
 *
 * Reads the job's `cron_enabled_<key>` setting; a missing or non-boolean row
 * falls back to the registry default.
 *
 * @param ctx - Query or mutation context
 * @param key - The job identifier
 * @returns True when the job should run
 */
export async function isCronJobEnabled(
  ctx: QueryCtx | MutationCtx,
  key: CronJobKey
): Promise<boolean> {
  const job = findCronJob(key);
  const setting = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", cronSettingKey(key)))
    .unique();
  if (typeof setting?.value === "boolean") return setting.value;
  return job?.defaultEnabled ?? false;
}

/**
 * Admin: list every toggleable background job with its enabled state.
 */
export const getCronJobs = query({
  args: {},
  returns: v.array(
    v.object({
      key: v.string(),
      label: v.string(),
      description: v.string(),
      schedule: v.string(),
      enabled: v.boolean(),
    })
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await Promise.all(
      CRON_JOBS.map(async (job) => ({
        key: job.key,
        label: job.label,
        description: job.description,
        schedule: job.schedule,
        enabled: await isCronJobEnabled(ctx, job.key),
      }))
    );
  },
});

/**
 * Admin: how the background jobs are doing, and how many lots are past their
 * close but not settled. Reads are bounded: one status row and setting per job,
 * the 100 earliest-closing published sales and 101 lots.
 */
export const getJobHealth = query({
  // Time alone does not re-run a query: the screen changes `tick` to refresh.
  args: { tick: v.optional(v.number()) },
  returns: v.object({
    jobs: v.array(
      v.object({
        key: v.string(),
        label: v.string(),
        state: v.union(
          v.literal("ok"),
          v.literal("off"),
          v.literal("failing"),
          v.literal("stalled")
        ),
        lastRunAt: v.union(v.number(), v.null()),
        lastFailureAt: v.union(v.number(), v.null()),
        lastError: v.union(v.string(), v.null()),
      })
    ),
    overdue: v.object({
      count: v.number(),
      capped: v.boolean(),
      settleEnabled: v.boolean(),
    }),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const jobs = await Promise.all(
      CRON_JOBS.map(async (job) => {
        const row = await ctx.db
          .query("cronStatus")
          .withIndex("by_key", (q) => q.eq("key", job.key))
          .unique();
        const enabled = await isCronJobEnabled(ctx, job.key);
        return {
          key: job.key,
          label: job.label,
          state: jobState(job, enabled, row, now),
          lastRunAt: row?.lastRunAt ?? null,
          lastFailureAt: row?.lastFailureAt ?? null,
          lastError: row?.lastError ?? null,
        };
      })
    );

    const published = await ctx.db
      .query("auctions")
      .withIndex("by_status_endTime", (q) => q.eq("status", "published"))
      .take(OVERDUE_SALE_CAP + 1);
    const due = await findDueLots(
      ctx,
      published.slice(0, OVERDUE_SALE_CAP),
      now - OVERDUE_GRACE_MS,
      OVERDUE_LOT_CAP + 1
    );

    return {
      jobs,
      overdue: {
        count: Math.min(due.length, OVERDUE_LOT_CAP),
        capped:
          due.length > OVERDUE_LOT_CAP || published.length > OVERDUE_SALE_CAP,
        settleEnabled: await isCronJobEnabled(ctx, "settle_expired_auctions"),
      },
    };
  },
});

/**
 * Admin: switch a background job on or off.
 *
 * Takes effect on the job's next scheduled run. Audit-logged.
 */
export const setCronJobEnabled = mutation({
  args: { key: v.string(), enabled: v.boolean() },
  returns: v.object({ success: v.boolean() }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const job = findCronJob(args.key);
    if (!job) {
      throw new Error(`Unknown background job: ${args.key}`);
    }

    if (args.enabled && !(await isCronJobEnabled(ctx, job.key))) {
      await markJobEnabled(ctx, job.key);
    }

    const settingKey = cronSettingKey(job.key);
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", settingKey))
      .unique();

    if (existing) {
      await ctx.db.patch("settings", existing._id, {
        value: args.enabled,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("settings", {
        key: settingKey,
        value: args.enabled,
        description: `Whether the "${job.label}" background job runs`,
        updatedAt: Date.now(),
      });
    }

    await logAudit(ctx, {
      action: "UPDATE_SETTING",
      targetId: settingKey,
      targetType: "setting",
      details: `Set background job "${job.label}" to ${
        args.enabled ? "enabled" : "disabled"
      }`,
    });

    return { success: true };
  },
});

/**
 * Internal: switch every background job on or off at once.
 *
 * Intended for the CLI, e.g.
 * `bunx convex run cronJobs:setAllCronJobsEnabled '{"enabled":false}' --prod`.
 */
export const setAllCronJobsEnabled = internalMutation({
  args: { enabled: v.boolean() },
  returns: v.number(),
  handler: async (ctx, args) => {
    for (const job of CRON_JOBS) {
      if (args.enabled && !(await isCronJobEnabled(ctx, job.key))) {
        await markJobEnabled(ctx, job.key);
      }
      const settingKey = cronSettingKey(job.key);
      const existing = await ctx.db
        .query("settings")
        .withIndex("by_key", (q) => q.eq("key", settingKey))
        .unique();
      if (existing) {
        await ctx.db.patch("settings", existing._id, {
          value: args.enabled,
          updatedAt: Date.now(),
        });
      } else {
        await ctx.db.insert("settings", {
          key: settingKey,
          value: args.enabled,
          description: `Whether the "${job.label}" background job runs`,
          updatedAt: Date.now(),
        });
      }
    }
    return CRON_JOBS.length;
  },
});

/*
 * The cron wrappers. A mutation job's work runs as a nested mutation (see
 * `runTracked`), so a throw undoes the work but the failure is still recorded.
 * A disabled job returns before any of this and writes nothing.
 */

/**
 * Cron wrapper: settle expired lots unless the job is disabled.
 *
 * A run with failed lots keeps what it settled and is recorded as failing. A
 * run with none clears that only once it has reached every due lot: failed lots
 * keep their place in the queue, so a full batch ahead of them can miss them.
 */
export const settleExpiredAuctions = internalMutation({
  args: {},
  returns: v.object({
    settled: v.number(),
    failed: v.number(),
    hasMore: v.boolean(),
  }),
  handler: async (
    ctx
  ): Promise<{ settled: number; failed: number; hasMore: boolean }> => {
    const nothing = { settled: 0, failed: 0, hasMore: false };
    if (!(await isCronJobEnabled(ctx, "settle_expired_auctions"))) {
      return nothing;
    }
    const { settled, failed, hasMore } = await runTracked<{
      settled: number;
      failed: number;
      hasMore: boolean;
      firstError?: string;
    }>(
      ctx,
      "settle_expired_auctions",
      () => ctx.runMutation(internal.cronWork.settle, {}),
      nothing,
      (run) => {
        if (run.failed > 0) {
          return {
            error: `${String(run.failed)} lot(s) could not be settled: ${run.firstError ?? ""}`,
          };
        }
        return run.hasMore ? "inconclusive" : {};
      }
    );
    return { settled, failed, hasMore };
  },
});

/**
 * Cron wrapper: expire overdue under-consideration lots unless the job is disabled.
 */
export const expireConsiderationLots = internalMutation({
  args: {},
  returns: v.object({ expired: v.number(), hasMore: v.boolean() }),
  handler: async (ctx): Promise<{ expired: number; hasMore: boolean }> => {
    if (!(await isCronJobEnabled(ctx, "expire_consideration_lots"))) {
      return { expired: 0, hasMore: false };
    }
    return await runTracked(
      ctx,
      "expire_consideration_lots",
      () => ctx.runMutation(internal.cronWork.expireConsideration, {}),
      { expired: 0, hasMore: false }
    );
  },
});

/**
 * Cron wrapper: delete abandoned drafts unless the job is disabled.
 */
export const cleanupAbandonedDrafts = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number(), errors: v.number() }),
  handler: async (ctx): Promise<{ deleted: number; errors: number }> => {
    if (!(await isCronJobEnabled(ctx, "cleanup_abandoned_drafts"))) {
      return { deleted: 0, errors: 0 };
    }
    return await runTracked(
      ctx,
      "cleanup_abandoned_drafts",
      () => ctx.runMutation(internal.cronWork.cleanupDrafts, {}),
      { deleted: 0, errors: 0 }
    );
  },
});

/**
 * Cron wrapper: clean up presence records unless the job is disabled.
 */
export const cleanupPresenceRecords = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (!(await isCronJobEnabled(ctx, "cleanup_presence_records"))) {
      return null;
    }
    await runTracked(
      ctx,
      "cleanup_presence_records",
      async () => {
        await ctx.runMutation(internal.presence.cleanup, {});
      },
      undefined
    );
    return null;
  },
});

/**
 * Cron wrapper: purge stale lot-viewer dedupe rows unless the job is disabled.
 */
export const purgeLotViewers = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number(), hasMore: v.boolean() }),
  handler: async (ctx): Promise<{ deleted: number; hasMore: boolean }> => {
    if (!(await isCronJobEnabled(ctx, "purge_lot_viewers"))) {
      return { deleted: 0, hasMore: false };
    }
    const result = await runTracked(
      ctx,
      "purge_lot_viewers",
      () => ctx.runMutation(internal.cronWork.purgeViewers, {}),
      { deleted: 0, hasMore: false }
    );
    if (result.hasMore) {
      // Keep draining the backlog; the rescheduled run re-checks the gate.
      await ctx.scheduler.runAfter(0, internal.cronJobs.purgeLotViewers, {});
    }
    return result;
  },
});

/**
 * Cron wrapper: refresh the precomputed engagement scores unless the job is
 * disabled.
 */
export const refreshEngagementScores = internalMutation({
  args: {},
  returns: v.object({
    auctions: v.number(),
    upserted: v.number(),
    removed: v.number(),
  }),
  handler: async (
    ctx
  ): Promise<{ auctions: number; upserted: number; removed: number }> => {
    if (!(await isCronJobEnabled(ctx, "refresh_engagement_scores"))) {
      return { auctions: 0, upserted: 0, removed: 0 };
    }
    return await runTracked(
      ctx,
      "refresh_engagement_scores",
      () => ctx.runMutation(internal.cronWork.refreshScores, {}),
      { auctions: 0, upserted: 0, removed: 0 }
    );
  },
});

/**
 * Cron wrapper: send due sale-open reminders unless the job is disabled. A
 * full batch reschedules itself through this wrapper, so the gate is re-checked.
 */
export const sendSaleReminders = internalMutation({
  args: {},
  returns: v.object({ sent: v.number(), hasMore: v.boolean() }),
  handler: async (ctx): Promise<{ sent: number; hasMore: boolean }> => {
    if (!(await isCronJobEnabled(ctx, "send_sale_reminders"))) {
      return { sent: 0, hasMore: false };
    }
    return await runTracked(
      ctx,
      "send_sale_reminders",
      () => ctx.runMutation(internal.cronWork.saleReminders, {}),
      { sent: 0, hasMore: false }
    );
  },
});

/**
 * Cron wrapper: send due closing-soon alerts unless the job is disabled. A
 * run that hit its notification bound reschedules itself through this wrapper,
 * so the gate is re-checked.
 */
export const sendClosingSoonAlerts = internalMutation({
  args: {},
  returns: v.object({ notified: v.number(), hasMore: v.boolean() }),
  handler: async (ctx): Promise<{ notified: number; hasMore: boolean }> => {
    if (!(await isCronJobEnabled(ctx, "send_closing_soon_alerts"))) {
      return { notified: 0, hasMore: false };
    }
    const result = await runTracked(
      ctx,
      "send_closing_soon_alerts",
      () => ctx.runMutation(internal.cronWork.closingSoonAlerts, {}),
      { notified: 0, hasMore: false }
    );
    if (result.hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.cronJobs.sendClosingSoonAlerts,
        {}
      );
    }
    return result;
  },
});

/**
 * Cron wrapper: send due pay-by reminders unless the job is disabled. A full
 * batch reschedules itself through this wrapper, so the gate is re-checked.
 */
export const sendPaymentReminders = internalMutation({
  args: {},
  returns: v.object({ sent: v.number(), hasMore: v.boolean() }),
  handler: async (ctx): Promise<{ sent: number; hasMore: boolean }> => {
    if (!(await isCronJobEnabled(ctx, "send_payment_reminders"))) {
      return { sent: 0, hasMore: false };
    }
    const result = await runTracked(
      ctx,
      "send_payment_reminders",
      () => ctx.runMutation(internal.cronWork.paymentReminders, {}),
      { sent: 0, hasMore: false }
    );
    if (result.hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.cronJobs.sendPaymentReminders,
        {}
      );
    }
    return result;
  },
});

/**
 * Cron wrapper: sweep orphaned uploads unless the job is disabled.
 */
export const sweepOrphanedUploads = internalAction({
  args: {},
  returns: v.object({ scanned: v.number(), deleted: v.number() }),
  handler: async (ctx): Promise<{ scanned: number; deleted: number }> => {
    // Gate first: a disabled job must do no work at all.
    const enabled: boolean = await ctx.runQuery(
      internal.cronJobs.isJobEnabled,
      { key: "sweep_orphaned_uploads" }
    );
    if (!enabled) return { scanned: 0, deleted: 0 };
    let result;
    try {
      result = await runOrphanSweep(ctx);
    } catch (error) {
      await ctx.runMutation(internal.cronJobs.recordActionRun, {
        key: "sweep_orphaned_uploads",
        error: String(error instanceof Error ? error.message : error),
      });
      throw error;
    }
    await ctx.runMutation(internal.cronJobs.recordActionRun, {
      key: "sweep_orphaned_uploads",
    });
    return result;
  },
});

/**
 * Cron wrapper: reset mock data unless the job is disabled.
 */
export const weeklyMockDataReset = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (!(await isCronJobEnabled(ctx, "weekly_mock_data_reset"))) {
      return null;
    }
    await runTracked(
      ctx,
      "weekly_mock_data_reset",
      async () => {
        await ctx.runMutation(internal.seed.weeklyReset, {});
      },
      undefined
    );
    return null;
  },
});

/**
 * Internal query used by the action wrapper below, since actions cannot read
 * the database directly.
 */
export const isJobEnabled = internalQuery({
  args: { key: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const job = findCronJob(args.key);
    if (!job) return false;
    return await isCronJobEnabled(ctx, job.key);
  },
});

/**
 * Internal: records an action job's run; `error` is set when it threw.
 */
export const recordActionRun = internalMutation({
  args: { key: v.string(), error: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const job = findCronJob(args.key);
    if (job) await recordJobResult(ctx, job.key, args.error);
    return null;
  },
});

/**
 * Cron wrapper: process error reports unless the job is disabled.
 */
export const processErrorReports = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const enabled: boolean = await ctx.runQuery(
      internal.cronJobs.isJobEnabled,
      { key: "process_error_reports" }
    );
    if (!enabled) return null;
    try {
      await ctx.runAction(internal.errors.processErrorReportsAction, {});
    } catch (error) {
      await ctx.runMutation(internal.cronJobs.recordActionRun, {
        key: "process_error_reports",
        error: String(error instanceof Error ? error.message : error),
      });
      throw error;
    }
    await ctx.runMutation(internal.cronJobs.recordActionRun, {
      key: "process_error_reports",
    });
    return null;
  },
});

/**
 * Marks sales that have just opened. Nothing else writes when a sale starts, so
 * a lot list Convex cached beforehand would go on leaving its lots out. Not
 * switchable: without it open lots can be missing from browsing.
 */
export const announceSaleOpenings = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const now = Date.now();
    const started = await ctx.db
      .query("auctions")
      .withIndex("by_status_startTime", (q) =>
        q.eq("status", "published").lte("startTime", now)
      )
      .collect();
    // Saved since it started: already marked, or changed, which did the same.
    const opened = started.filter((sale) => sale.updatedAt < sale.startTime);
    await Promise.all(
      opened.map((sale) =>
        ctx.db.patch("auctions", sale._id, { updatedAt: now })
      )
    );
    return opened.length;
  },
});
