import { useEffect, useState } from "react";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { CircleDollarSign } from "lucide-react";

import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import { formatBoundedCount, type PayoutView } from "@/lib/payouts";

import { MarkPaidDialog } from "./MarkPaidDialog";
import { PayoutItem } from "./PayoutItem";
import type { PayoutRow } from "./payoutRow";

/** Rows loaded per page. */
export const PAYOUT_PAGE_SIZE = 20;

interface PayoutsPanelProps {
  /** To pay or Paid (kept in the URL by the page). */
  view: PayoutView;
  onViewChange: (view: PayoutView) => void;
}

/**
 * Finance → Payouts (adminlots-r1): "Seller payouts" with To pay and Paid
 * counts, the payout days note, the list (To pay oldest due first, Paid
 * newest transfer first) with Show more, and the Mark paid dialog.
 *
 * @param props - Component props
 * @param props.view - The selected view
 * @param props.onViewChange - Called with the newly selected view
 * @returns The panel
 */
export function PayoutsPanel({ view, onViewChange }: PayoutsPanelProps) {
  const summary = useQuery(api.admin.sellerPayouts.getPayoutSummary);
  const list = usePaginatedQuery(
    api.admin.sellerPayouts.listPayouts,
    { status: view },
    { initialNumItems: PAYOUT_PAGE_SIZE }
  );
  const [target, setTarget] = useState<PayoutRow | null>(null);
  // Ticks so a payout tips into "Overdue" while the page stays open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  // Another admin may mark it paid while the dialog is open: it then leaves
  // the To pay list and there is nothing left to mark.
  const dialogRow =
    target === null
      ? null
      : (list.results.find((row) => row.payoutId === target.payoutId) ?? null);

  return (
    <section aria-labelledby="seller-payouts-heading">
      <h2
        id="seller-payouts-heading"
        className="font-display text-section leading-tight font-semibold"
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

      {list.status === "LoadingFirstPage" ? (
        <div className="flex justify-center p-8">
          <LoadingIndicator />
        </div>
      ) : list.results.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 border-b border-border py-12 text-muted-foreground">
          <CircleDollarSign className="size-6" aria-hidden="true" />
          <p className="text-body text-foreground">
            {view === "pending" ? "No payouts due" : "No payouts paid yet"}
          </p>
        </div>
      ) : (
        <>
          <ul
            aria-label={view === "pending" ? "Payouts to pay" : "Paid payouts"}
            className="divide-y divide-border border-b border-border"
          >
            {list.results.map((row) => (
              <PayoutItem
                key={row.payoutId}
                row={row}
                now={now}
                onMarkPaid={setTarget}
              />
            ))}
          </ul>
          {list.status === "CanLoadMore" || list.status === "LoadingMore" ? (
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

      {dialogRow?.status === "pending" ? (
        <MarkPaidDialog
          row={dialogRow}
          onClose={() => {
            setTarget(null);
          }}
        />
      ) : null}
    </section>
  );
}
