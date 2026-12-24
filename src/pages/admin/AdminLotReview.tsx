import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";

import { AdminLayout } from "@/components/admin/AdminLayout";
import { PhotoFrame } from "@/components/ds/PhotoFrame";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/useNow";
import { formatSastDate } from "@/lib/dates";
import { placeLine } from "@/lib/sellerPage";
import { cn } from "@/lib/utils";

import AdminLots from "./AdminLots";
import { LotReviewDetail } from "./lot-review/LotReviewDetail";
import { ReportSummary } from "./lot-review/ReportSummary";
import { ReviewDeadline } from "./lot-review/ReviewDeadline";

type ReviewSettings = FunctionReturnType<
  typeof api.admin.lots.getReviewSettings
>;
type ReviewRow = FunctionReturnType<
  typeof api.admin.lots.listReviewLots
>["page"][number];
type ReviewView = "pending" | "returned" | "drafts" | "approved";
const PAGE_SIZE = 25;
const rowLayout =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 md:gap-4";
const pendingColumns =
  "md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]";
const historyColumns =
  "md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,2fr)]";

function QueueRow({
  row,
  view,
  settings,
  now,
}: {
  row: ReviewRow;
  view: ReviewView;
  settings: ReviewSettings;
  now: number;
}) {
  const name = row.title || "Untitled draft";
  return (
    <li
      className={cn(
        rowLayout,
        view === "pending" ? pendingColumns : historyColumns,
        "py-3"
      )}
    >
      <div className="col-span-2 flex min-w-0 items-center gap-3 md:col-span-1">
        <PhotoFrame
          src={row.thumbnail}
          alt={name}
          className="w-16 shrink-0 md:w-18"
        />
        <div className="min-w-0">
          <h2 className="break-words font-sans font-semibold leading-tight">
            {name}
          </h2>
          <p className="text-sm text-muted-foreground">
            {placeLine(row.location, row.province ?? null)}
          </p>
        </div>
      </div>
      <div className="text-sm text-muted-foreground">
        {row.date === null ? (
          view === "drafts" ? (
            "Save date unknown"
          ) : row.reports ? (
            "Hide date unknown"
          ) : (
            "Submission date unknown"
          )
        ) : (
          <>
            <span className="md:sr-only">
              {view === "pending"
                ? row.reports
                  ? "Hidden "
                  : "Sent "
                : view === "returned"
                  ? "Returned "
                  : view === "approved"
                    ? "Approved "
                    : "Last saved "}
            </span>
            {formatSastDate(row.date)}
          </>
        )}
      </div>
      <div
        className={cn(
          "row-start-3 min-w-0 text-sm md:row-auto",
          view !== "pending" && "col-span-2 md:col-span-1"
        )}
      >
        {row.reports && <ReportSummary reports={row.reports} />}
        {view === "pending" && (
          <ReviewDeadline
            submittedAt={row.date}
            target={settings.approvalBusinessDays}
            proclaimed={settings.proclaimedHolidays}
            now={now}
          />
        )}
        {view === "returned" && (
          <p className="whitespace-pre-wrap break-words">
            {row.reason ?? "No reason recorded"}
          </p>
        )}
        {(view === "approved" || view === "returned") &&
          row.reviewer &&
          row.date !== null && (
            <p className="text-sm text-muted-foreground">
              {view === "approved" ? "Approved" : "Returned"} by {row.reviewer}{" "}
              on {formatSastDate(row.date)}
            </p>
          )}
        {view === "drafts" && (
          <p>
            {row.photoCount} of {settings.minPhotos} photos
          </p>
        )}
      </div>
      {view === "pending" && (
        <Button
          asChild
          variant="outline"
          size="sm"
          className="col-start-2 row-span-2 row-start-2 min-h-11 self-center md:col-start-auto md:row-span-1 md:row-start-auto md:min-h-9"
        >
          <Link
            to={`/admin/lots?review=${row._id}`}
            aria-label={`Review ${name}`}
          >
            Review
          </Link>
        </Button>
      )}
    </li>
  );
}

function ReviewQueue({
  settings,
  now,
}: {
  settings: ReviewSettings;
  now: number;
}) {
  const [view, setView] = useState<ReviewView>("pending");
  const list = usePaginatedQuery(
    api.admin.lots.listReviewLots,
    { view },
    { initialNumItems: PAGE_SIZE }
  );
  // Missing legacy timestamps sort before dates in Convex. Read them after
  // the timed queue so overdue submissions are always first across pages.
  const legacy = usePaginatedQuery(
    api.admin.lots.listReviewLots,
    view === "pending" && list.status === "Exhausted"
      ? { view: "legacy" }
      : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const hidden = usePaginatedQuery(
    api.admin.lots.listReviewLots,
    view === "pending" ? { view: "hidden" } : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const showLegacy = view === "pending" && list.status === "Exhausted";
  const activePage = showLegacy ? legacy : list;
  const rows = showLegacy ? [...list.results, ...legacy.results] : list.results;
  const loading =
    activePage.status === "LoadingFirstPage" ||
    activePage.status === "LoadingMore";
  // Both first pages before anything is listed: whichever came second would
  // push the other down the screen.
  const firstLoad =
    list.status === "LoadingFirstPage" ||
    (view === "pending" && hidden.status === "LoadingFirstPage");
  const options = (
    [
      ["pending", "To review", settings.pending],
      ["returned", "Returned", settings.returned],
      ["drafts", "Drafts", settings.drafts],
      ["approved", "Approved", settings.approved],
    ] as const
  ).map(([value, label, count]) => ({
    value,
    label: count > 100 ? `${label} 100+` : label,
    count: count <= 100 ? count : undefined,
  }));
  return (
    <section aria-label="Lots">
      <SegmentedControl
        options={options}
        value={view}
        onChange={setView}
        ariaLabel="Lot status"
        className="max-w-full max-sm:[&>button]:px-1.5"
      />
      {view === "pending" && (
        <div className="mt-3 mb-2 flex justify-between gap-2 text-xs text-muted-foreground md:mt-4 md:text-sm">
          <p>
            Review within{" "}
            <strong className="ml-1 text-foreground">
              {settings.approvalBusinessDays} business{" "}
              {settings.approvalBusinessDays === 1 ? "day" : "days"}
            </strong>
          </p>
          <p>Oldest first</p>
        </div>
      )}
      {firstLoad ? (
        // A screen high, so nothing is in view below it to be pushed down.
        <div className="flex min-h-dvh items-start justify-center py-8">
          <LoadingIndicator />
        </div>
      ) : (
        <>
          {view === "pending" && hidden.results.length > 0 && (
            <section aria-labelledby="report-hidden-heading" className="mb-4">
              <h2
                id="report-hidden-heading"
                className="border-y border-border py-2 font-sans text-sm font-semibold"
              >
                Hidden by reports
              </h2>
              <ul className="divide-y divide-border border-b border-border">
                {hidden.results.map((row) => (
                  <QueueRow
                    key={row._id}
                    row={row}
                    view="pending"
                    settings={settings}
                    now={now}
                  />
                ))}
              </ul>
              {hidden.status === "CanLoadMore" && (
                <Button
                  variant="outline"
                  className="mt-3"
                  onClick={() => {
                    hidden.loadMore(PAGE_SIZE);
                  }}
                >
                  Load more hidden lots
                </Button>
              )}
            </section>
          )}
          {rows.length > 0 && (
            <>
              <div
                aria-hidden="true"
                className={cn(
                  rowLayout,
                  view === "pending" ? pendingColumns : historyColumns,
                  "hidden border-y border-border py-3 text-xs font-medium md:grid",
                  view !== "pending" && "mt-4"
                )}
              >
                <span>Lot</span>
                <span>
                  {view === "pending"
                    ? "Submitted"
                    : view === "returned"
                      ? "Returned"
                      : view === "approved"
                        ? "Reviewed"
                        : "Last saved"}
                </span>
                <span>
                  {view === "pending"
                    ? "Review deadline"
                    : view === "returned"
                      ? "Reason sent to seller"
                      : view === "approved"
                        ? "Decision"
                        : "Progress"}
                </span>
                {view === "pending" && (
                  <span className="invisible px-3">Review</span>
                )}
              </div>
              <ul className="divide-y divide-border border-y border-border md:border-t-0">
                {rows.map((row) => (
                  <QueueRow
                    key={row._id}
                    row={row}
                    view={view}
                    settings={settings}
                    now={now}
                  />
                ))}
              </ul>
            </>
          )}
          {(loading ||
            (view === "pending" &&
              (hidden.status === "LoadingFirstPage" ||
                hidden.status === "LoadingMore"))) && (
            <div className="flex justify-center py-8">
              <LoadingIndicator />
            </div>
          )}
          {!loading &&
            rows.length === 0 &&
            (view !== "pending" ||
              (hidden.status === "Exhausted" &&
                hidden.results.length === 0)) && (
              <div className="mt-4 grid h-40 place-content-center justify-items-center gap-3 border-y border-border text-sm text-muted-foreground">
                <Check className="size-5" aria-hidden="true" />
                <p>
                  {view === "pending"
                    ? "Nothing to review"
                    : view === "returned"
                      ? "No returned lots"
                      : view === "approved"
                        ? "No approved lots"
                        : "No drafts"}
                </p>
              </div>
            )}
          {activePage.status === "CanLoadMore" && (
            <div className="mt-4 flex justify-center">
              <Button
                variant="outline"
                onClick={() => {
                  activePage.loadMore(PAGE_SIZE);
                }}
              >
                Load more
              </Button>
            </div>
          )}
          <div className="mt-3 flex justify-end">
            <Button asChild variant="ghost" className="text-primary">
              <Link to="/admin/lots?view=all">
                All lots <ChevronRight aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * Main admin Lots route, including the review and existing inventory views.
 * @returns The requested view in the admin layout.
 */
export default function AdminLotReview() {
  const [params] = useSearchParams();
  const review = params.get("review");
  const inventory = params.has("lotId") || params.get("view") === "all";
  const settings = useQuery(
    api.admin.lots.getReviewSettings,
    inventory ? "skip" : {}
  );
  const lot = useQuery(
    api.admin.lots.getReviewLot,
    !inventory && review ? { lotId: review } : "skip"
  );
  const now = useNow();

  if (inventory) return <AdminLots />;
  return (
    <AdminLayout compact title={review ? "Lot review" : "Lots"}>
      {review && (
        <Link
          to="/admin/lots"
          className="mb-2 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          <ChevronLeft className="size-4" aria-hidden="true" /> To review
        </Link>
      )}
      {settings === undefined || (review && lot === undefined) ? (
        <div className="flex justify-center py-8">
          <LoadingIndicator />
        </div>
      ) : review ? (
        lot ? (
          <LotReviewDetail
            key={lot._id}
            lot={lot}
            settings={settings}
            now={now}
          />
        ) : (
          <p className="py-8 text-sm text-muted-foreground">
            This lot is no longer waiting for review.
          </p>
        )
      ) : (
        <ReviewQueue settings={settings} now={now} />
      )}
    </AdminLayout>
  );
}
