import { useRef } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

import { AdminConnectionError } from "@/components/admin/AdminConnectionError";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { JobHealthAlert } from "@/components/admin/JobHealthAlert";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import { useLoadingTimeout } from "@/hooks/useLoadingTimeout";
import { formatSastWeekday } from "@/lib/dates";
import { jobWarnings } from "@/lib/jobHealth";

import { sastDateKey } from "../../../convex/lib/sastDay";
import { TodayBusiness } from "./TodayBusiness";
import { TodayLive } from "./TodayLive";
import { TodayWork, TodayWorkSummary } from "./TodayWork";
import { useTodayDashboard } from "./useTodayDashboard";

function SectionHeading({
  id,
  title,
  link,
}: {
  id: string;
  title: string;
  link?: { to: string; text: string };
}) {
  return (
    <div className="flex min-h-11 items-center justify-between border-b">
      <h2 id={id} className="font-sans text-base font-bold">
        {title}
      </h2>
      {link && (
        <Button
          variant="ghost"
          asChild
          className="min-h-11 px-1 text-meta text-primary"
        >
          <Link to={link.to}>
            {link.text}
            <ChevronRight aria-hidden="true" className="size-4" />
          </Link>
        </Button>
      )}
    </div>
  );
}

function SectionStatus({
  hasData,
  error,
  pending,
  active = true,
  title,
  retry,
  skeletonRows,
}: {
  hasData: boolean;
  error: boolean;
  pending: boolean;
  active?: boolean;
  title: string;
  retry: () => void;
  skeletonRows: number;
}) {
  const timedOut = useLoadingTimeout(active && pending);
  if (error || timedOut) {
    return (
      <AdminConnectionError
        title={`${title} could not load`}
        description={
          hasData
            ? "Showing the last update. Try refreshing this section."
            : "Try again to refresh this section."
        }
        onRetry={retry}
        iconSize="sm"
        className="mt-3 rounded-md motion-reduce:animate-none"
      />
    );
  }
  if (hasData || !pending) return null;

  return (
    <div role="status" aria-label={`Loading ${title}`}>
      {active && (
        <div className="flex items-center gap-2 py-2 text-meta text-muted-foreground">
          <span aria-hidden="true" className="motion-reduce:hidden">
            <LoadingIndicator size="sm" />
          </span>
          Loading…
        </div>
      )}
      <div
        aria-hidden="true"
        className="divide-y border-b motion-safe:animate-pulse"
      >
        {Array.from({ length: skeletonRows }, (_, index) => (
          <div
            key={index}
            className="flex h-11 items-center justify-between gap-4 px-1"
          >
            <span className="h-3 w-2/5 rounded bg-muted" />
            <span className="h-3 w-1/6 rounded bg-muted" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Renders the admin Today screen with actionable work, live bids and business results.
 * @returns The Today page in the shared admin shell.
 */
export default function AdminDashboard() {
  const liveRef = useRef<HTMLElement>(null);
  const dashboard = useTodayDashboard(liveRef);
  const {
    queues,
    sales,
    bids,
    business,
    queueData,
    liveData,
    bidData,
    businessData,
    health,
    healthData,
    failures,
    now,
    visible,
  } = dashboard;
  const jobHealth = health instanceof Error ? health : healthData;
  const jobWarning = jobWarnings(jobHealth).length > 0;
  const hasFailedLots =
    !(failures instanceof Error) && (failures?.failures.length ?? 0) > 0;

  return (
    <AdminLayout
      compact
      title="Today"
      titleDetail={
        queueData === undefined ||
        (queueData.allClear && (jobHealth === undefined || jobWarning)) ? (
          // Holds the work count's line, so the page does not move. "All clear"
          // waits for job health, so a warning never has to take it back.
          <p
            aria-hidden="true"
            data-testid="work-summary-space"
            className="text-meta"
          >
            &nbsp;
          </p>
        ) : (
          <TodayWorkSummary data={queueData} />
        )
      }
      headerAction={
        <time
          dateTime={sastDateKey(now)}
          className="text-meta text-muted-foreground"
        >
          {formatSastWeekday(now)}
        </time>
      }
    >
      <div className="mb-4 empty:hidden">
        <JobHealthAlert
          data={jobHealth}
          showLink
          hasFailedLots={hasFailedLots}
        />
      </div>
      <div className="grid gap-6 text-sm lg:grid-cols-[minmax(0,1.24fr)_minmax(0,1fr)] lg:gap-8">
        <section aria-labelledby="today-work">
          <SectionHeading id="today-work" title="Needs you" />
          {queueData && (
            <TodayWork
              data={queueData}
              now={now}
              nextOpeningAt={liveData?.nextOpeningAt}
              jobWarning={jobWarning}
            />
          )}
          {visible && (
            <SectionStatus
              key={dashboard.requestTicks.queues}
              title="Needs you"
              hasData={queueData !== undefined}
              pending={queues === undefined}
              error={queues instanceof Error}
              retry={dashboard.retryQueues}
              skeletonRows={4}
            />
          )}
        </section>
        <div className="min-w-0 space-y-6">
          <section aria-labelledby="today-live" ref={liveRef}>
            <SectionHeading
              id="today-live"
              title="Live now"
              link={{ to: "/admin/marketplace", text: "Live monitor" }}
            />
            {liveData && bidData && (
              <TodayLive sales={liveData} bids={bidData} now={now} />
            )}
            {visible && (
              <SectionStatus
                key={dashboard.requestTicks.live}
                title="Live now"
                hasData={liveData !== undefined && bidData !== undefined}
                pending={sales === undefined || bids === undefined}
                error={sales instanceof Error || bids instanceof Error}
                active={dashboard.liveActive}
                retry={dashboard.retryLive}
                skeletonRows={2}
              />
            )}
          </section>
          <section aria-labelledby="today-business">
            <SectionHeading
              id="today-business"
              title="Business"
              link={{ to: "/admin/finance", text: "Finance" }}
            />
            {businessData && <TodayBusiness data={businessData} />}
            {visible && (
              <SectionStatus
                key={dashboard.requestTicks.business}
                title="Business"
                hasData={businessData !== undefined}
                pending={business === undefined}
                error={business instanceof Error}
                retry={dashboard.retryBusiness}
                skeletonRows={3}
              />
            )}
          </section>
        </div>
      </div>
    </AdminLayout>
  );
}
