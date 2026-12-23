/**
 * Run records and stall detection for the background jobs in
 * `convex/cronRegistry.ts`.
 */
import { findCronJob } from "../cronRegistry";
import type { CronJobDefinition, CronJobKey } from "../cronRegistry";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/**
 * A healthy job's run is stored at most this often, which caps a job that runs
 * every minute at about 96 writes a day. A change between good and failing is
 * stored at once.
 */
export const RUN_RECORD_INTERVAL_MS = 15 * 60_000;
/** Back-to-back runs of one backlog are recorded once. */
const BACKLOG_RECORD_GAP_MS = 60_000;
const SCHEDULING_SLACK_MS = 5 * 60_000;
const MAX_ERROR_LENGTH = 300;

/**
 * What a run that did not throw says about the job: fine (`{}`), failed in part
 * (`{ error }`), or `"inconclusive"` when it did not see enough to tell, which
 * leaves the stored outcome as it is.
 */
export type RunOutcome = { error?: string } | "inconclusive";

/** How a job is doing, as shown to admins. */
export type JobState = "ok" | "off" | "failing" | "stalled";

/**
 * How long an enabled job may be silent: two runs, or two record intervals for
 * jobs that run more often than they are recorded, plus slack.
 *
 * @param job - The job definition
 * @returns The threshold in milliseconds
 */
export function stallThresholdMs(job: CronJobDefinition): number {
  return (
    2 * Math.max(job.intervalMs, RUN_RECORD_INTERVAL_MS) + SCHEDULING_SLACK_MS
  );
}

/**
 * Classifies a job. A job with no record (newly deployed, never toggled) is
 * "ok", because there is nothing to measure silence from.
 *
 * @param job - The job definition
 * @param enabled - Whether the job is switched on
 * @param row - The job's status row, if any
 * @param now - The current time
 * @returns The job's state
 */
export function jobState(
  job: CronJobDefinition,
  enabled: boolean,
  row: Doc<"cronStatus"> | null,
  now: number
): JobState {
  if (!enabled) return "off";
  if (!row) return "ok";
  const lastSeen = Math.max(
    row.lastRunAt ?? 0,
    row.lastFailureAt ?? 0,
    row.enabledAt ?? 0
  );
  if (now - lastSeen > stallThresholdMs(job)) return "stalled";
  return row.failing ? "failing" : "ok";
}

function findStatus(ctx: MutationCtx, key: CronJobKey) {
  return ctx.db
    .query("cronStatus")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}

/**
 * Restarts a job's stall clock when an admin switches it on, and drops a
 * failure from before it was switched off.
 *
 * @param ctx - Mutation context
 * @param key - The job identifier
 */
export async function markJobEnabled(
  ctx: MutationCtx,
  key: CronJobKey
): Promise<void> {
  const row = await findStatus(ctx, key);
  const patch = { enabledAt: Date.now(), failing: false };
  if (row) await ctx.db.patch("cronStatus", row._id, patch);
  else await ctx.db.insert("cronStatus", { key, ...patch });
}

/**
 * Stores the outcome of a run, skipping the write when the stored outcome is
 * the same and still recent.
 *
 * @param ctx - Mutation context
 * @param key - The job identifier
 * @param error - The failure message; absent when the run succeeded
 */
export async function recordJobResult(
  ctx: MutationCtx,
  key: CronJobKey,
  error?: string
): Promise<void> {
  const now = Date.now();
  const failing = error !== undefined;
  const row = await findStatus(ctx, key);
  if (row?.failing === failing) {
    const last = (failing ? row.lastFailureAt : row.lastRunAt) ?? 0;
    // Jobs that run no more often than this are recorded on every scheduled
    // run; their backlog continuations are not.
    const interval = findCronJob(key)?.intervalMs ?? 0;
    const gap =
      interval < RUN_RECORD_INTERVAL_MS
        ? RUN_RECORD_INTERVAL_MS
        : BACKLOG_RECORD_GAP_MS;
    if (last >= (row.enabledAt ?? 0) && now - last < gap) {
      return;
    }
  }
  const patch = failing
    ? {
        failing,
        lastFailureAt: now,
        lastError: error.slice(0, MAX_ERROR_LENGTH),
      }
    : { failing, lastRunAt: now };
  if (row) await ctx.db.patch("cronStatus", row._id, patch);
  else await ctx.db.insert("cronStatus", { key, ...patch });
}

/**
 * Runs a mutation job and records how it went. `run` must do its work through
 * `ctx.runMutation`: that nested mutation is its own sub-transaction, so a
 * throw rolls back the work while the failure record still commits. A job that
 * carries on past a failed item reports it through `outcomeOf`, so its other
 * work stays committed.
 *
 * @param ctx - Mutation context of the cron wrapper
 * @param key - The job identifier
 * @param run - Runs the job's nested mutation
 * @param onFailure - What the wrapper returns when the job threw
 * @param outcomeOf - Reads the outcome from the result; success by default
 * @returns The job's result, or `onFailure`
 */
export async function runTracked<T>(
  ctx: MutationCtx,
  key: CronJobKey,
  run: () => Promise<T>,
  onFailure: T,
  outcomeOf: (result: T) => RunOutcome = () => ({})
): Promise<T> {
  let result: T;
  try {
    result = await run();
  } catch (error) {
    console.error(`Background job ${key} failed`, error);
    await recordJobResult(
      ctx,
      key,
      String(error instanceof Error ? error.message : error)
    );
    return onFailure;
  }
  const outcome = outcomeOf(result);
  if (outcome !== "inconclusive") {
    await recordJobResult(ctx, key, outcome.error);
  }
  return result;
}
