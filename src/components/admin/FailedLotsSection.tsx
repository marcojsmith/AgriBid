import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "convex/_generated/api";
import { Check, Info, Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { LotChip } from "@/components/ds/LotChip";
import { SoftPill } from "@/components/ds/SoftPill";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { QueryResult } from "@/hooks/useLastResult";
import { formatSastDate } from "@/lib/dates";
import { cn, getErrorMessage } from "@/lib/utils";

type FailureList = FunctionReturnType<typeof api.admin.settlementFailures.list>;
type Failure = FailureList["failures"][number];
type RetryResult = FunctionReturnType<
  typeof api.admin.settlementFailures.retry
>;

/** A lot the admin retried, as it looked then. No result while in flight. */
interface Attempt {
  failure: Failure;
  result?: RetryResult;
}

const SETTLED_LABELS = {
  sold: "sold",
  unsold: "unsold",
  under_consideration: "under consideration",
  pending_review: "sent back for review",
} as const;

const COLUMNS =
  "xl:grid xl:grid-cols-[minmax(0,270px)_minmax(0,1fr)_8rem_8rem_6rem] xl:items-start xl:gap-x-4";

function ErrorText({ error }: { error: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(false);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || expanded) return;
    const measure = () => {
      setClamped(node.scrollHeight > node.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [error, expanded]);

  return (
    <div className="mt-2 min-w-0 xl:mt-0">
      {/* The padding is outside the clamp, so no fourth line shows in it. */}
      <div className="rounded bg-muted px-2 py-1.5">
        <p
          ref={ref}
          className={cn(
            "font-mono text-xs leading-normal wrap-anywhere",
            !expanded && "line-clamp-3"
          )}
        >
          {error}
        </p>
      </div>
      {clamped && !expanded && (
        <Button
          type="button"
          variant="link"
          className="min-h-11 px-0 text-meta font-semibold underline xl:min-h-9"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(true);
          }}
        >
          Show full error
        </Button>
      )}
    </div>
  );
}

function resultLabel(result: RetryResult): string {
  if (result.outcome === "failed") return "Failed again";
  if (result.outcome === "not_due") return "Not due or no longer failing";
  return `Settled: ${SETTLED_LABELS[result.status]}`;
}

function ResultPill({ result }: { result: RetryResult }) {
  const [icon, tone] =
    result.outcome === "failed"
      ? ([TriangleAlert, "urgent"] as const)
      : result.outcome === "not_due"
        ? ([Info, "outline"] as const)
        : ([Check, "ok"] as const);
  return (
    <SoftPill icon={icon} tone={tone} className="text-meta">
      {resultLabel(result)}
    </SoftPill>
  );
}

function FailureRow({
  failure,
  result,
  listed,
  busy,
  onRetry,
}: {
  failure: Failure;
  result?: RetryResult;
  listed: boolean;
  busy: boolean;
  onRetry: () => void;
}) {
  // A settled lot, or one that left the list, has nothing more to act on.
  const done =
    result?.outcome === "settled" || (result?.outcome === "not_due" && !listed);
  const failedAgain = result?.outcome === "failed";
  const error = failedAgain ? result.error : failure.error;
  const titleRef = useRef<HTMLParagraphElement>(null);

  // A result that removes the focused Retry button would drop focus to the body.
  useLayoutEffect(() => {
    if (done && document.activeElement === document.body) {
      titleRef.current?.focus();
    }
  }, [done]);

  return (
    <li className={cn("border-b py-4 xl:py-3.5", COLUMNS)}>
      <div className="min-w-0">
        {failedAgain && (
          <div className="mb-2">
            <ResultPill result={result} />
          </div>
        )}
        <div className="flex items-start gap-2">
          {failure.lotNumber !== null && (
            <LotChip number={failure.lotNumber} className="shrink-0" />
          )}
          <div className="min-w-0 break-words">
            <p
              ref={titleRef}
              tabIndex={-1}
              data-title={failure.lotId}
              className="rounded-sm text-base leading-snug font-semibold"
            >
              {failure.title}
            </p>
            {failure.saleTitle !== null && (
              <p className="text-meta text-muted-foreground">
                {failure.saleTitle}
              </p>
            )}
          </div>
        </div>
        {result && !failedAgain && (
          <div className="mt-2.5">
            <ResultPill result={result} />
          </div>
        )}
      </div>
      {!done && (
        <>
          <ErrorText key={error} error={error} />
          <div className="mt-2.5 flex items-end justify-between gap-3 xl:contents">
            <dl className="num grid grid-cols-[auto_auto] gap-x-2.5 text-meta xl:contents">
              <div className="contents xl:block">
                <dt className="text-muted-foreground xl:sr-only">
                  First failed
                </dt>
                <dd>{formatSastDate(failure.firstFailedAt)}</dd>
              </div>
              <div className="contents xl:block">
                <dt className="text-muted-foreground xl:sr-only">Last tried</dt>
                <dd>{formatSastDate(failure.lastFailedAt)}</dd>
              </div>
            </dl>
            <Button
              type="button"
              variant="outline"
              className="h-11 min-w-22 aria-disabled:opacity-50 xl:h-9 xl:justify-self-end"
              data-retry={failure.lotId}
              // Not `disabled`: focus returns here while the lot is settling.
              aria-disabled={busy}
              aria-busy={busy}
              aria-label={`Retry ${failure.title}`}
              onClick={busy ? undefined : onRetry}
            >
              {busy && (
                <Loader2
                  aria-hidden="true"
                  className="size-4 motion-safe:animate-spin"
                />
              )}
              Retry
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

/**
 * The admin list of lots that failed to settle, each with a confirmed retry
 * (ADR 0040). A retried lot keeps its row and result until the admin leaves.
 * Renders nothing while loading, or when nothing is failing and nothing was
 * retried. Says so when the list cannot be read, so that is not taken for
 * nothing failing.
 *
 * @returns The section, or null
 */
export function FailedLotsSection() {
  // useQueries reports a failed read as a value, so the page still works.
  const requests = useMemo(
    () => ({
      list: { query: api.admin.settlementFailures.list, args: {} },
    }),
    []
  );
  const { list } = useQueries(requests) as { list: QueryResult<FailureList> };
  const jobs = useQuery(api.cronJobs.getCronJobs);
  const retry = useMutation(api.admin.settlementFailures.retry);
  const [attempts, setAttempts] = useState<
    Partial<Record<Failure["lotId"], Attempt>>
  >({});
  const [confirming, setConfirming] = useState<Failure | null>(null);
  const [open, setOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const sectionRef = useRef<HTMLElement>(null);
  // A ref, so a second press before the next render still sees the first.
  const inFlight = useRef(new Set<Failure["lotId"]>());

  const data = list instanceof Error ? undefined : list;
  const listed = new Map(data?.failures.map((entry) => [entry.lotId, entry]));
  const rows = new Map(listed);
  for (const attempt of Object.values(attempts)) {
    if (attempt && !rows.has(attempt.failure.lotId)) {
      rows.set(attempt.failure.lotId, attempt.failure);
    }
  }
  const unreadable = list instanceof Error;
  if (rows.size === 0 && !unreadable) return null;

  // Oldest failure first, so a row does not move when it is retried.
  const sorted = [...rows.values()].sort(
    (a, b) => a.firstFailedAt - b.firstFailedAt
  );
  const count = listed.size;
  const settleJob = jobs?.find((job) => job.key === "settle_expired_auctions");

  const settle = async (failure: Failure) => {
    const { lotId } = failure;
    if (inFlight.current.has(lotId)) return;
    inFlight.current.add(lotId);
    const previous = attempts[failure.lotId];
    setAnnouncement("");
    setAttempts((all) => ({ ...all, [lotId]: { failure } }));
    try {
      const result = await retry({ lotId });
      setAttempts((all) => ({ ...all, [lotId]: { failure, result } }));
      setAnnouncement(`${failure.title}: ${resultLabel(result)}`);
    } catch (err) {
      setAttempts((all) => ({ ...all, [lotId]: previous }));
      toast.error(getErrorMessage(err, "Failed to retry settlement"));
    } finally {
      inFlight.current.delete(lotId);
    }
  };

  // The dialog has no Trigger, so Radix would drop focus to the body.
  const returnFocus = (event: Event) => {
    event.preventDefault();
    if (!confirming) return;
    const find = (name: string) =>
      sectionRef.current?.querySelector<HTMLElement>(
        `[data-${name}="${confirming.lotId}"]`
      );
    (find("retry") ?? find("title"))?.focus();
  };

  return (
    <section
      ref={sectionRef}
      aria-labelledby="failed-lots"
      className="min-w-0 lg:col-span-3"
    >
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div className="flex items-baseline gap-2.5">
        <h2
          id="failed-lots"
          className="font-display text-section font-semibold"
        >
          Failed to settle
        </h2>
        {count > 0 && (
          <span className="num rounded-sm bg-urgent-soft px-2 py-0.5 text-meta font-semibold text-urgent-fg">
            {count}
            {data?.capped ? "+" : ""}{" "}
            {count === 1 && !data?.capped ? "lot" : "lots"}
          </span>
        )}
      </div>
      {unreadable && (
        <p role="alert" className="mt-0.5 text-meta text-urgent-fg">
          Could not load the failed lots.
        </p>
      )}
      {count > 0 && settleJob && (
        <p className="mt-0.5 text-meta text-muted-foreground">
          {settleJob.enabled
            ? "The settle job keeps retrying these."
            : "Settlement is off, so nothing retries these."}
        </p>
      )}
      {sorted.length > 0 && (
        <>
          <div
            aria-hidden="true"
            className={cn(
              "mt-4 hidden border-b pb-2 text-xs font-semibold text-muted-foreground",
              COLUMNS
            )}
          >
            <span>Lot</span>
            <span>Error</span>
            <span>First failed</span>
            <span>Last tried</span>
          </div>
          <ul className="mt-3 border-t xl:mt-0 xl:border-t-0">
            {sorted.map((failure) => {
              const attempt = attempts[failure.lotId];
              return (
                <FailureRow
                  key={failure.lotId}
                  failure={failure}
                  result={attempt?.result}
                  listed={listed.has(failure.lotId)}
                  busy={attempt !== undefined && attempt.result === undefined}
                  onRetry={() => {
                    setConfirming(failure);
                    setOpen(true);
                  }}
                />
              );
            })}
          </ul>
        </>
      )}
      {data?.capped && count > 0 && (
        <p className="mt-2 text-meta text-muted-foreground">
          Showing {count}. There may be more.
        </p>
      )}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent onCloseAutoFocus={returnFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming?.lotNumber == null
                ? "Retry this lot?"
                : `Retry lot ${String(confirming.lotNumber)}?`}
            </AlertDialogTitle>
            <p className="text-meta break-words text-muted-foreground">
              {confirming?.title}
            </p>
            <AlertDialogDescription className="text-base text-foreground">
              This settles the lot now. If it sells, the winner is set, fees are
              charged and the payment deadline starts. Notices are sent.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="h-11"
              onClick={() => {
                if (confirming) void settle(confirming);
              }}
            >
              Settle lot
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
