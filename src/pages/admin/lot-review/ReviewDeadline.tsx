import { formatSastWeekday } from "@/lib/dates";
import { cn } from "@/lib/utils";

import {
  closeOfBusinessDay,
  countSouthAfricanBusinessDays,
} from "../../../../convex/lib/businessDays";

/**
 * The deadline and current business day of an admin review.
 * @param root0 - Deadline display properties.
 * @param root0.submittedAt - Submission timestamp, if recorded.
 * @param root0.target - Target number of business days.
 * @param root0.now - Current time in epoch milliseconds.
 * @param root0.proclaimed - One-off public holidays (`YYYY-MM-DD`) to skip.
 * @param root0.inline - Lay out the label and queue age on one line.
 * @returns A deadline and queue age when the date is known.
 */
export function ReviewDeadline({
  submittedAt,
  target,
  now,
  proclaimed,
  inline = false,
}: {
  submittedAt: number | null;
  target: number;
  now: number;
  proclaimed: readonly string[];
  inline?: boolean;
}) {
  if (submittedAt === null) return null;
  const deadline = closeOfBusinessDay(submittedAt, target, proclaimed);
  const overdue = now > deadline;
  const dueToday = !overdue && now > deadline - 86_400_000;
  const days = countSouthAfricanBusinessDays(submittedAt, now, proclaimed);
  return (
    <div
      className={cn(
        "flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs md:text-sm",
        !inline && "md:flex-col"
      )}
    >
      <span
        className={cn(
          "font-semibold",
          (overdue || dueToday) &&
            "rounded bg-warning/15 px-2 py-1 text-xs text-foreground"
        )}
      >
        {overdue
          ? "Overdue"
          : dueToday
            ? "Due today"
            : `Due ${formatSastWeekday(deadline)}`}
      </span>
      <span className="text-muted-foreground">
        {days} business {days === 1 ? "day" : "days"}
        {!inline && " in queue"}
      </span>
    </div>
  );
}
