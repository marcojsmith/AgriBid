import { useEffect, useState } from "react";
import { useMutation, usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { AlertTriangle, Clock } from "lucide-react";
import { toast } from "sonner";
import { api } from "convex/_generated/api";

import { SoftPill } from "@/components/ds/SoftPill";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/useNow";
import { formatCurrency } from "@/lib/currency";
import { formatSastDayMonth } from "@/lib/dates";
import { ADMIN_HOLD_TEXT, ROLE_LABEL } from "@/lib/invoices";
import { getErrorMessage } from "@/lib/utils";

/** Waiting rows loaded per page. */
export const WAITING_PAGE_SIZE = 20;

type WaitingRow = FunctionReturnType<
  typeof api.admin.invoices.listWaiting
>["page"][number];

/**
 * One invoice still to be issued.
 *
 * @param props - Component props
 * @param props.row - The waiting row
 * @param props.now - The clock (ms)
 * @returns The list item
 */
function WaitingItem({ row, now }: { row: WaitingRow; now: number }) {
  const overdue = row.dueAt < now;
  const lot =
    row.lotNumber === undefined ? row.lotTitle : `Lot ${String(row.lotNumber)}`;
  return (
    <li className="flex items-start justify-between gap-4 border-b border-border py-3">
      <div className="min-w-0">
        <p className="font-bold break-words">
          {row.recipientName ?? "Name not held"}
        </p>
        <p className="text-sm text-muted-foreground">
          {ROLE_LABEL[row.role]} · {lot} · paid {formatSastDayMonth(row.paidAt)}
        </p>
        {row.reason === "invoicing_off" ? null : (
          <p className="text-sm text-muted-foreground">
            {ADMIN_HOLD_TEXT[row.reason]}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {row.total === undefined ? null : (
          <p className="num font-bold whitespace-nowrap">
            {formatCurrency(row.total)}
          </p>
        )}
        <SoftPill tone="warn" icon={overdue ? AlertTriangle : Clock}>
          {overdue ? "Overdue, due" : "Due"} {formatSastDayMonth(row.dueAt)}
        </SoftPill>
      </div>
    </li>
  );
}

/**
 * The invoices held back, soonest due first, and the button that issues every
 * one that is now complete. Nothing when none wait.
 *
 * @param props - Component props
 * @param props.enabled - Whether invoicing is on
 * @returns The section
 */
export function WaitingInvoices({ enabled }: { enabled: boolean }) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.admin.invoices.listWaiting,
    {},
    { initialNumItems: WAITING_PAGE_SIZE }
  );
  const issueWaiting = useMutation(api.admin.invoices.issueWaiting);
  const [busy, setBusy] = useState(false);
  const now = useNow(60_000);

  // Issuing can empty the loaded pages while later ones still hold rows.
  const emptyPage = results.length === 0 && status === "CanLoadMore";
  useEffect(() => {
    if (emptyPage) loadMore(WAITING_PAGE_SIZE);
  }, [emptyPage, loadMore]);

  if (results.length === 0 && status === "Exhausted") return null;
  if (results.length === 0) {
    return (
      <div className="flex justify-center p-4">
        <LoadingIndicator />
      </div>
    );
  }

  const issueAll = async () => {
    setBusy(true);
    let issued = 0;
    let waiting = 0;
    let cursor: string | null = null;
    try {
      for (;;) {
        const batch: FunctionReturnType<
          typeof api.admin.invoices.issueWaiting
        > = await issueWaiting({ cursor });
        issued += batch.issued;
        waiting += batch.stillWaiting;
        if (batch.done) break;
        cursor = batch.cursor;
      }
      toast.success(
        `${String(issued)} issued, ${String(waiting)} still waiting.`
      );
    } catch (err) {
      toast.error(
        `${getErrorMessage(err, "Couldn't issue the waiting invoices.")} ${String(issued)} issued before it stopped.`
      );
    } finally {
      setBusy(false);
    }
  };

  const count = `${String(results.length)}${status === "Exhausted" ? "" : "+"}`;
  return (
    <section aria-labelledby="waiting-invoices-heading" className="mb-6">
      <h2
        id="waiting-invoices-heading"
        className="font-display text-xl font-semibold"
      >
        Waiting ({count})
      </h2>
      <ul>
        {results.map((row) => (
          <WaitingItem key={row.waitingId} row={row} now={now} />
        ))}
      </ul>
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <Button
          variant="outline"
          className="mt-3 w-full md:w-auto"
          disabled={status === "LoadingMore"}
          onClick={() => {
            loadMore(WAITING_PAGE_SIZE);
          }}
        >
          Show more waiting
        </Button>
      ) : null}
      <Button
        className="mt-3 h-12 w-full disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 md:ml-2 md:w-auto"
        disabled={!enabled || busy}
        onClick={() => {
          void issueAll();
        }}
      >
        {busy ? "Issuing…" : "Issue waiting invoices"}
      </Button>
    </section>
  );
}
