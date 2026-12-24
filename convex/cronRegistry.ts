/**
 * Registry of scheduled background jobs that admins can switch on or off.
 *
 * Convex cron schedules are static (set in `convex/crons.ts` at deploy time),
 * so "disabling" a job means its cron wrapper (`convex/cronJobs.ts`) reads the
 * matching `settings` row and returns early. The registry is the single source
 * of truth for the job keys, labels and schedule descriptions shown in the UI.
 */

/** Identifier of a toggleable background job. */
export type CronJobKey =
  | "settle_expired_auctions"
  | "expire_consideration_lots"
  | "cleanup_abandoned_drafts"
  | "cleanup_presence_records"
  | "sweep_orphaned_uploads"
  | "process_error_reports"
  | "purge_lot_viewers"
  | "refresh_engagement_scores"
  | "send_sale_reminders"
  | "send_closing_soon_alerts"
  | "send_payment_reminders"
  | "weekly_mock_data_reset"
  | "announce_sale_openings";

/** Static description of a toggleable background job. */
export interface CronJobDefinition {
  key: CronJobKey;
  label: string;
  description: string;
  schedule: string;
  /** The gap between runs set in `convex/crons.ts`; drives stall detection. */
  intervalMs: number;
  /** Whether the job runs when no setting has been stored (most jobs: opt-in, off). */
  defaultEnabled: boolean;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** All toggleable background jobs, in display order. */
export const CRON_JOBS: readonly CronJobDefinition[] = [
  {
    key: "settle_expired_auctions",
    label: "Settle expired auctions",
    description:
      "Marks lots as sold/unsold and closes auctions once their end time passes. Disabling it means no lot will settle.",
    schedule: "Every 1 minute",
    intervalMs: MINUTE_MS,
    defaultEnabled: false,
  },
  {
    key: "expire_consideration_lots",
    label: "Expire lots under consideration",
    description:
      "Marks lots as not sold when the seller's 48 hours to accept the top bid pass. Disabling it leaves those lots waiting past the deadline.",
    schedule: "Every 5 minutes",
    intervalMs: 5 * MINUTE_MS,
    defaultEnabled: true,
  },
  {
    key: "cleanup_presence_records",
    label: "Clean up presence records",
    description: "Deletes stale online-presence records.",
    schedule: "Every 15 minutes",
    intervalMs: 15 * MINUTE_MS,
    defaultEnabled: false,
  },
  {
    key: "cleanup_abandoned_drafts",
    label: "Clean up abandoned drafts",
    description: "Deletes draft lots (and their files) older than 30 days.",
    schedule: "Daily at 00:00 UTC",
    intervalMs: DAY_MS,
    defaultEnabled: false,
  },
  {
    key: "sweep_orphaned_uploads",
    label: "Sweep orphaned uploads",
    description:
      "Deletes uploaded files nothing refers to, on the second daily run that finds them unused. Registered uploads are kept for 7 days first. Each run reads every lot, profile, sale, registration document, help ticket and reply, queued file delete, legal page, FAQ and setting, plus up to 400 upload records and about 10,000 lookups for the files checked.",
    schedule: "Every 24 hours",
    intervalMs: DAY_MS,
    defaultEnabled: false,
  },
  {
    key: "process_error_reports",
    label: "Process error reports",
    description:
      "Turns pending error reports into GitHub issues (also requires GitHub error reporting to be enabled).",
    schedule: "Daily at 02:00 UTC",
    intervalMs: DAY_MS,
    defaultEnabled: false,
  },
  {
    key: "purge_lot_viewers",
    label: "Purge lot viewer records",
    description:
      "Deletes the per-viewer lot view dedupe records older than 24 hours.",
    schedule: "Every 24 hours",
    intervalMs: DAY_MS,
    defaultEnabled: true,
  },
  {
    key: "refresh_engagement_scores",
    label: "Refresh engagement scores",
    description:
      "Recomputes the most-engaged-lot ranking (bids, watchers, views) for live auctions.",
    schedule: "Every 5 minutes",
    intervalMs: 5 * MINUTE_MS,
    defaultEnabled: true,
  },
  {
    key: "send_sale_reminders",
    label: "Send sale reminders",
    description:
      "Sends the push notification to everyone who tapped Remind me when a sale opens. Also requires Push reminders to be switched on in Admin settings.",
    schedule: "Every 1 minute",
    intervalMs: MINUTE_MS,
    defaultEnabled: true,
  },
  {
    key: "send_closing_soon_alerts",
    label: "Send closing-soon alerts",
    description:
      "Sends the 1-hour-before-close push to everyone who watches a lot. Also requires Watched-lot alerts to be switched on in Admin settings.",
    schedule: "Every 5 minutes",
    intervalMs: 5 * MINUTE_MS,
    defaultEnabled: true,
  },
  {
    key: "send_payment_reminders",
    label: "Send payment reminders",
    description:
      "Tells buyers a day before their won-lot payment is due, once per deadline (in-app, plus push unless they switched Lots you win off). A date an admin extended is reminded from 06:00 on the due day.",
    schedule: "Every 15 minutes",
    intervalMs: 15 * MINUTE_MS,
    defaultEnabled: true,
  },
  {
    key: "announce_sale_openings",
    label: "Refresh lists when sales open",
    description:
      "Marks sales that have just opened, so lot lists already loaded show their lots. Disabling it can leave a newly opened sale out of browsing.",
    schedule: "Every 1 minute",
    intervalMs: MINUTE_MS,
    defaultEnabled: true,
  },
  {
    key: "weekly_mock_data_reset",
    label: "Weekly mock data reset",
    description:
      "Wipes all mock application data and reseeds it (demo deployments only).",
    schedule: "Every 7 days",
    intervalMs: 7 * DAY_MS,
    defaultEnabled: false,
  },
];

/**
 * Build the `settings` table key that stores a job's enabled flag.
 *
 * @param key - The job identifier
 * @returns The settings key, e.g. `cron_enabled_settle_expired_auctions`
 */
export function cronSettingKey(key: string): string {
  return `cron_enabled_${key}`;
}

/**
 * Look up a job definition by key.
 *
 * @param key - Candidate job identifier
 * @returns The definition, or undefined when the key is not a known job
 */
export function findCronJob(key: string): CronJobDefinition | undefined {
  return CRON_JOBS.find((job) => job.key === key);
}
