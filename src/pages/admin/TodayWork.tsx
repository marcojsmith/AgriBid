import { Link } from "react-router-dom";
import { Check, ChevronRight, Clock, TriangleAlert } from "lucide-react";

import { SoftPill } from "@/components/ds/SoftPill";
import { formatNumber } from "@/lib/currency";
import { formatSastDate, formatSastWeekday } from "@/lib/dates";
import { PAYOUTS_PATH } from "@/lib/payouts";

import type { TodayQueues } from "./useTodayDashboard";

type Queue = TodayQueues["queues"][number];
type QueueKey = Queue["key"];

const destinations: Record<QueueKey, { label: string; to: string }> = {
  lotReview: { label: "Review lots", to: "/admin/lots" },
  draftSales: {
    label: "Draft sales due to open",
    to: "/admin/auctions?status=draft",
  },
  buyerPayments: {
    label: "Confirm payments",
    to: "/admin/payments?status=paid_claimed",
  },
  sellerPayouts: { label: "Send payouts", to: PAYOUTS_PATH },
  depositClaims: {
    label: "Check deposits",
    to: "/admin/deposits?status=paid_claimed",
  },
  depositRefunds: {
    label: "Refund deposits",
    to: "/admin/deposits?status=refund_requested",
  },
  buyerDocuments: { label: "Verify buyers", to: "/admin/users" },
  sellerBios: { label: "Review seller bios", to: "/admin/seller-bios" },
  lotReports: { label: "Review lot reports", to: "/admin/moderation" },
  sellerReports: { label: "Review seller reports", to: "/admin/moderation" },
  supportTickets: {
    label: "Answer support tickets",
    to: "/admin/support?view=tickets",
  },
  transportQuotes: {
    label: "Handle transport requests",
    to: "/admin/support?view=transport",
  },
  latePayments: {
    label: "Chase late payments",
    to: "/admin/payments?status=awaiting",
  },
};

function queueBand(row: Queue) {
  if (row.overdueCount > 0) return "Overdue";
  if (row.dueTodayCount > 0 || (row.blocked ?? 0) > 0) return "Due today";
  return "Waiting";
}

function waitLabel(at: number | null, now: number) {
  if (at === null) return "Wait time unavailable";
  const hours = Math.max(0, Math.floor((now - at) / 3_600_000));
  if (hours === 0) return "Waiting less than an hour";
  if (hours < 48)
    return `Waiting ${String(hours)} ${hours === 1 ? "hour" : "hours"}`;
  return `Waiting since ${formatSastWeekday(at)}`;
}

function formatCount(count: number, partial: boolean) {
  return `${formatNumber(count)}${partial ? "+" : ""}`;
}

function WorkRow({
  queue,
  row,
  now,
}: {
  queue: QueueKey;
  row?: Queue;
  now: number;
}) {
  const {
    [queue]: { label, to },
  } = destinations;
  const overdue = row?.overdueCount ?? 0;
  const dueToday = row?.dueTodayCount ?? 0;
  const untimed = row?.legacyUntimed ?? 0;
  const blocked = row?.blocked ?? 0;

  return (
    <li className="border-b">
      <Link
        to={to}
        className="grid min-h-[53px] grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded px-1 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <span className="min-w-0">
          <span className="block font-semibold">{label}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-muted-foreground">
            {row === undefined ? (
              "Unavailable"
            ) : (
              <>
                {row.oldestDueAt !== null && (
                  <span>Due {formatSastWeekday(row.oldestDueAt)}</span>
                )}
                {overdue > 0 && (
                  <SoftPill
                    icon={TriangleAlert}
                    tone="urgent"
                    className="text-meta"
                  >
                    {formatCount(overdue, row.capped)} overdue
                  </SoftPill>
                )}
                {dueToday > 0 && (
                  <SoftPill icon={Clock} tone="warn" className="text-meta">
                    {overdue > 0 || row.capped
                      ? `${formatCount(dueToday, row.capped)} due today`
                      : "Due today"}
                  </SoftPill>
                )}
                {queue !== "draftSales" ? (
                  <span>{waitLabel(row.oldestAt, now)}</span>
                ) : (
                  row.count > 0 && (
                    <span>
                      {row.readinessUnchecked
                        ? "Readiness unchecked"
                        : "Ready to publish"}
                    </span>
                  )
                )}
                {blocked > 0 && (
                  <SoftPill
                    icon={TriangleAlert}
                    tone="warn"
                    className="text-meta"
                  >
                    {formatNumber(blocked)} {blocked === 1 ? "needs" : "need"}{" "}
                    fixing
                  </SoftPill>
                )}
                {untimed > 0 && row.oldestAt !== null && (
                  <span>{formatNumber(untimed)} without a timestamp</span>
                )}
              </>
            )}
          </span>
        </span>
        <span className="font-semibold tabular-nums">
          {row && formatCount(row.count + blocked, row.capped)}
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-4 text-muted-foreground"
        />
      </Link>
    </li>
  );
}

/**
 * Summarises the work queues below the Today title.
 * @param props - Component props.
 * @param props.data - The server-ordered queues and authoritative all-clear flag.
 * @returns The count of open work and overdue items, or the all-clear label.
 */
export function TodayWorkSummary({ data }: { data: TodayQueues }) {
  if (data.allClear) return <p className="text-meta text-ok-fg">All clear</p>;

  const total = data.queues.reduce(
    (sum, row) => sum + row.count + (row.blocked ?? 0),
    0
  );
  const overdue = data.queues.reduce((sum, row) => sum + row.overdueCount, 0);
  const partial =
    data.unavailable.length > 0 || data.queues.some((row) => row.capped);
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-meta text-muted-foreground">
      {overdue > 0 && (
        <>
          <span className="inline-flex items-center gap-1 font-semibold text-urgent-fg">
            <TriangleAlert className="size-3.5" aria-hidden="true" />{" "}
            {formatCount(overdue, partial)} overdue
          </span>
          <span aria-hidden="true">·</span>
        </>
      )}
      {total === 0 && partial
        ? "Work count unavailable"
        : `${formatCount(total, partial)} open`}
    </p>
  );
}

/**
 * Shows actionable work and unavailable queues in the order supplied by Convex.
 * @param props - Component props.
 * @param props.data - The queue data.
 * @param props.now - The current wall time in milliseconds.
 * @param props.nextOpeningAt - The next opening time, when known.
 * @param props.jobWarning - Whether a background job warning is showing.
 * @returns The work queues or the all-clear state.
 */
export function TodayWork({
  data,
  now,
  nextOpeningAt,
  jobWarning = false,
}: {
  data: TodayQueues;
  now: number;
  nextOpeningAt?: number;
  jobWarning?: boolean;
}) {
  if (data.allClear) {
    return (
      <div className="flex items-start gap-2 border-b py-4">
        <Check
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-ok-fg"
        />
        <div>
          <p className="font-semibold">
            {jobWarning
              ? "No work is waiting in the queues."
              : "Nothing needs your attention."}
          </p>
          {nextOpeningAt !== undefined && nextOpeningAt > now && (
            <p className="mt-0.5 text-meta text-muted-foreground">
              Next sale opens {formatSastDate(nextOpeningAt)}.
            </p>
          )}
        </div>
      </div>
    );
  }
  const actionable = data.queues.filter(
    (row) => row.count > 0 || row.capped || (row.blocked ?? 0) > 0
  );
  return (
    <>
      <ul>
        {actionable.flatMap((row, index) => {
          const band = queueBand(row);
          const previous = index > 0 ? actionable.at(index - 1) : undefined;
          const item = (
            <WorkRow key={row.key} queue={row.key} row={row} now={now} />
          );
          if (previous && queueBand(previous) === band) return [item];
          return [
            <li key={band} role="presentation">
              <h3 className="px-1 pt-3 pb-1 font-sans text-meta font-medium text-muted-foreground">
                {band}
              </h3>
            </li>,
            item,
          ];
        })}
      </ul>
      {data.unavailable.length > 0 && (
        <ul aria-label="Unavailable queues">
          {data.unavailable.map((key) => (
            <WorkRow key={key} queue={key} now={now} />
          ))}
        </ul>
      )}
    </>
  );
}
