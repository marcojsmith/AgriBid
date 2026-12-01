import { useEffect, useRef, useState } from "react";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { AlertTriangle, CircleDollarSign } from "lucide-react";

import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/useNow";
import { formatSastDate } from "@/lib/dates";
import { formatBoundedCount, type PayoutView } from "@/lib/payouts";

import { MarkPaidDialog, type MarkPaidCloseReason } from "./MarkPaidDialog";
import { PayoutItem } from "./PayoutItem";
import { lotLabel, type PayoutRow } from "./payoutRow";

/** Rows loaded per page. */
export const PAYOUT_PAGE_SIZE = 20;

type PayoutIssues = FunctionReturnType<
  typeof api.admin.sellerPayouts.listPayoutIssues
>;
type IssueReason = PayoutIssues["issues"][number]["reason"];

/**
 * Why a confirmed sale has no payout record, in words.
 *
 * @param reason - The reason code
 * @returns The sentence
 */
function issueText(reason: IssueReason): string {
  switch (reason) {
    case "no_confirmation_date":
      return "No confirmation date, so there is no due date.";
    case "lot_missing":
      return "The lot was deleted.";
    case "lot_not_sold":
      return "The lot is no longer marked sold.";
    case "not_recorded":
      return "Confirmed before payout records existed. Run the payout backfill.";
  }
}

/**
 * "Needs attention": confirmed buyer payments that have no payout record, each
 * with why. Read-only: they can't be marked paid until resolved. When the
 * bounded scan stopped short without finding any, it says older sales weren't
 * checked instead (ADR 0023).
 *
 * @param props - Component props
 * @param props.issues - The rows and whether the list stops short
 * @returns The section
 */
function NeedsAttention({ issues }: { issues: PayoutIssues }) {
  return (
    <section
      aria-labelledby="payouts-attention-heading"
      className="border-b border-border py-4"
    >
      <h3
        id="payouts-attention-heading"
        className="flex items-center gap-2 text-base font-semibold"
      >
        <AlertTriangle className="size-4 text-warn-fg" aria-hidden="true" />
        Needs attention
      </h3>
      {issues.issues.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">
          Only the latest confirmed sales were checked for a missing payout
          record. If a seller&apos;s payout is missing, contact support.
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            Confirmed buyer payments with no payout record. They can&apos;t be
            marked paid until this is resolved.
          </p>
          <IssueList issues={issues} />
        </>
      )}
    </section>
  );
}

/**
 * The Needs attention rows, and a note when the list stops short.
 *
 * @param props - Component props
 * @param props.issues - The rows and whether the list stops short
 * @returns The list
 */
function IssueList({ issues }: { issues: PayoutIssues }) {
  return (
    <>
      <ul className="mt-2 divide-y divide-border">
        {issues.issues.map((issue) => (
          <li key={issue.paymentId} className="py-2">
            <p className="text-body font-semibold break-words">
              {lotLabel(issue)}
            </p>
            <p className="text-sm text-muted-foreground">
              Payment <span className="num">{issue.paymentReference}</span>
              {issue.confirmedAt === undefined
                ? null
                : ` · confirmed ${formatSastDate(issue.confirmedAt)}`}
            </p>
            <p className="text-sm">{issueText(issue.reason)}</p>
          </li>
        ))}
      </ul>
      {issues.capped ? (
        <p className="mt-1 text-sm text-muted-foreground">
          Showing the first {String(issues.issues.length)}. There may be more.
        </p>
      ) : null}
    </>
  );
}

interface PayoutsPanelProps {
  /** To pay or Paid (kept in the URL by the page). */
  view: PayoutView;
  onViewChange: (view: PayoutView) => void;
}

/**
 * Finance → Payouts (adminlots-r1): "Seller payouts" with To pay and Paid
 * counts, the payout days note, "Needs attention" for confirmed sales with no
 * payout record (only when there are any), the list (To pay oldest due first,
 * Paid newest transfer first) with Show more, and the Mark paid dialog.
 *
 * Focus: cancelling Mark paid returns it to the button that opened it; after
 * a save, or when another admin pays that payout while the dialog is open
 * (it closes with "Already marked paid"), it moves to the next row's Mark
 * paid, or to the "Seller payouts" heading when there is no next row.
 *
 * @param props - Component props
 * @param props.view - The selected view
 * @param props.onViewChange - Called with the newly selected view
 * @returns The panel
 */
export function PayoutsPanel({ view, onViewChange }: PayoutsPanelProps) {
  const summary = useQuery(api.admin.sellerPayouts.getPayoutSummary);
  const issues = useQuery(api.admin.sellerPayouts.listPayoutIssues);
  const list = usePaginatedQuery(
    api.admin.sellerPayouts.listPayouts,
    { status: view },
    { initialNumItems: PAYOUT_PAGE_SIZE }
  );
  const [target, setTarget] = useState<PayoutRow | null>(null);
  // Ticks so a payout tips into "Overdue" while the page stays open.
  const now = useNow(60_000);

  // The open payout as the live list has it now. Another admin may pay it
  // while the dialog is open: it then leaves the To pay list ("gone").
  const liveRow =
    target === null
      ? null
      : (list.results.find((row) => row.payoutId === target.payoutId) ?? null);
  const gone =
    target !== null &&
    list.status !== "LoadingFirstPage" &&
    liveRow?.status !== "pending";

  const heading = useRef<HTMLHeadingElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  // The list as it was while the open payout was still in it, so "the next
  // row" can be found after it has gone.
  const shownWithTarget = useRef<PayoutRow[]>([]);
  // Where focus goes once the dialog has closed: a row's Mark paid, or the
  // heading. This effect runs after every render; it waits until the dialog
  // has gone (its focus trap would pull focus back) and a target is set.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (liveRow) shownWithTarget.current = list.results;
    const next = focusNext.current;
    if (next === null || target !== null) return;
    focusNext.current = null;
    const el =
      next === "heading"
        ? heading.current
        : (buttons.current.get(next) ?? heading.current);
    el?.focus();
  });

  const closeDialog = (row: PayoutRow, reason: MarkPaidCloseReason) => {
    if (reason === "cancelled") {
      focusNext.current = row.payoutId;
    } else {
      const order = shownWithTarget.current;
      const at = order.findIndex((r) => r.payoutId === row.payoutId);
      const toPay = new Set(
        list.results
          .filter((r) => r.status === "pending" && r.payoutId !== row.payoutId)
          .map((r) => r.payoutId)
      );
      const next = order.slice(at + 1).find((r) => toPay.has(r.payoutId));
      focusNext.current = next ? next.payoutId : "heading";
    }
    setTarget(null);
  };

  const issueCount = issues?.issues.length ?? 0;
  const showIssues =
    view === "pending" && (issueCount > 0 || issues?.capped === true);
  const canLoadMore =
    list.status === "CanLoadMore" || list.status === "LoadingMore";
  // To pay's empty state depends on the issue scan, so wait for it too.
  const waitingForIssues = view === "pending" && issues === undefined;

  let emptyText = "No payouts paid yet";
  if (view === "pending") {
    if (issueCount > 0) {
      emptyText = `No payout records to pay. ${issues?.capped ? `${String(issueCount)}+` : String(issueCount)} confirmed ${issueCount === 1 ? "sale needs" : "sales need"} attention above.`;
    } else if (issues?.capped) {
      // The scan stopped short: older sales were not checked.
      emptyText = "No payout records to pay in the latest confirmed sales.";
    } else {
      emptyText = "No payouts due";
    }
  }

  return (
    <section aria-labelledby="seller-payouts-heading">
      <h2
        id="seller-payouts-heading"
        ref={heading}
        tabIndex={-1}
        className="font-display text-section leading-tight font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Seller payouts
      </h2>
      <div className="mt-3 flex flex-col gap-2 border-b border-border pb-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl
          ariaLabel="Payout status"
          value={view}
          onChange={onViewChange}
          options={[
            {
              value: "pending",
              label: "To pay",
              ...(summary && { count: formatBoundedCount(summary.pending) }),
            },
            {
              value: "paid",
              label: "Paid",
              ...(summary && { count: formatBoundedCount(summary.paid) }),
            },
          ]}
        />
        {summary ? (
          <p className="text-sm text-muted-foreground">
            Due {String(summary.payoutDays)} days after buyer payment
            confirmation.
          </p>
        ) : null}
      </div>

      {showIssues && issues ? <NeedsAttention issues={issues} /> : null}

      {list.status === "LoadingFirstPage" ? (
        <div className="flex justify-center p-8">
          <LoadingIndicator />
        </div>
      ) : (
        <>
          {list.results.length > 0 ? (
            <ul
              aria-label={
                view === "pending" ? "Payouts to pay" : "Paid payouts"
              }
              className="divide-y divide-border border-b border-border"
            >
              {list.results.map((row) => (
                <PayoutItem
                  key={row.payoutId}
                  row={row}
                  now={now}
                  onMarkPaid={setTarget}
                  markPaidRef={(button) => {
                    if (button) buttons.current.set(row.payoutId, button);
                    else buttons.current.delete(row.payoutId);
                  }}
                />
              ))}
            </ul>
          ) : null}
          {/* Empty only once nothing more can load and the scan is in. */}
          {list.results.length === 0 &&
          list.status === "Exhausted" &&
          waitingForIssues ? (
            <div className="flex justify-center p-8">
              <LoadingIndicator />
            </div>
          ) : null}
          {list.results.length === 0 &&
          list.status === "Exhausted" &&
          !waitingForIssues ? (
            <div className="flex flex-col items-center justify-center gap-2 border-b border-border px-4 py-12 text-center text-muted-foreground">
              <CircleDollarSign className="size-6" aria-hidden="true" />
              <p className="text-body text-foreground">{emptyText}</p>
            </div>
          ) : null}
          {canLoadMore ? (
            <div className="flex justify-center pt-4">
              <Button
                variant="outline"
                disabled={list.status === "LoadingMore"}
                onClick={() => {
                  list.loadMore(PAYOUT_PAGE_SIZE);
                }}
              >
                {list.status === "LoadingMore" ? "Loading…" : "Show more"}
              </Button>
            </div>
          ) : null}
        </>
      )}

      {target === null ? null : (
        <MarkPaidDialog
          row={liveRow ?? target}
          gone={gone}
          onClose={(reason) => {
            closeDialog(target, reason);
          }}
        />
      )}
    </section>
  );
}
