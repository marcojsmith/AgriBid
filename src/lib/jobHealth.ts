import type { FunctionReturnType } from "convex/server";
import type { api } from "convex/_generated/api";

import { formatSastDate } from "@/lib/dates";

/** The result of the admin job health query. */
export type JobHealth = FunctionReturnType<typeof api.cronJobs.getJobHealth>;

function problems({ jobs, overdue }: JobHealth): string[] {
  const lines: string[] = [];
  if (overdue.count > 0 || overdue.capped) {
    const one = overdue.count === 1 && !overdue.capped;
    const count = `${String(overdue.count)}${overdue.capped ? "+" : ""}`;
    const off = overdue.settleEnabled ? "" : " The settle job is off.";
    lines.push(
      overdue.count === 0
        ? `Too many open sales to check them all for overdue lots.${off}`
        : `${count} ${one ? "lot is past its" : "lots are past their"} close and not settled.${off}`
    );
  }
  for (const job of jobs) {
    if (job.state === "stalled") {
      let since = "has not run since it was switched on.";
      if (job.lastRunAt !== null) {
        since = `has stalled. Last run ${formatSastDate(job.lastRunAt)}.`;
      } else if (job.lastFailureAt !== null) {
        since = `has stalled. Last failed ${formatSastDate(job.lastFailureAt)}.`;
      }
      lines.push(`${job.label} ${since}`);
    } else if (job.state === "failing" && job.lastFailureAt !== null) {
      lines.push(`${job.label} failed ${formatSastDate(job.lastFailureAt)}.`);
    }
  }
  return lines;
}

/**
 * The warnings to show for a job health result. Empty while loading or when all
 * is well, so a screen can tell whether it may claim that nothing is wrong.
 *
 * @param data - The health result, or the error from reading it
 * @returns One sentence per problem
 */
export function jobWarnings(data: JobHealth | Error | undefined): string[] {
  if (data === undefined) return [];
  return data instanceof Error
    ? ["Background jobs could not be checked."]
    : problems(data);
}
