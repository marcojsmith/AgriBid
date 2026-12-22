import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, usePaginatedQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { Banknote, Copy } from "lucide-react";
import { toast } from "sonner";

import { AdminLayout } from "@/components/admin/AdminLayout";
import { ExtendPayByDialog } from "@/components/admin/payments/ExtendPayByDialog";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatRand } from "@/lib/currency";
import { formatSastDate } from "@/lib/dates";
import { getErrorMessage } from "@/lib/utils";

import { isPayByOverdue } from "../../../convex/lib/sastDay";

/** One won-lot payment in the queue. */
type PaymentRow = FunctionReturnType<
  typeof api.admin.lotPayments.listLotPayments
>["page"][number];

type PaymentStatus = PaymentRow["status"];

/** The status tabs, in the order they are worked. */
const TABS: readonly {
  value: PaymentStatus;
  label: string;
  empty: string;
}[] = [
  {
    value: "paid_claimed",
    label: "Paid, to check",
    empty: "No payments to check",
  },
  {
    value: "awaiting",
    label: "Awaiting payment",
    empty: "No payments are waiting on a buyer",
  },
  {
    value: "confirmed",
    label: "Confirmed",
    empty: "No confirmed payments yet",
  },
];

/** Rows loaded per page. */
const PAGE_SIZE = 50;

/**
 * Whether the buyer is late: still awaiting, past the pay-by day (the same
 * rule as the buyer's screens and the Today queue). A claimed payment is
 * waiting on us.
 *
 * @param row - The payment row
 * @param now - The current time in ms
 * @returns True when overdue
 */
function isOverdue(row: PaymentRow, now: number): boolean {
  return row.status === "awaiting" && isPayByOverdue(row.payBy, now);
}

/**
 * Copies a payment reference to the clipboard and says so.
 *
 * @param reference - The reference to copy
 */
async function copyReference(reference: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(reference);
    toast.success("Reference copied");
  } catch {
    toast.error("Couldn't copy the reference");
  }
}

/**
 * One payment in the list: what the buyer owes, by when, and the confirm step.
 *
 * @param props - Component props
 * @param props.row - The payment
 * @param props.now - The current time in ms, for the overdue check
 * @param props.onConfirm - Called to start confirming this payment
 * @param props.onExtend - Called to give the buyer more time
 * @returns The list item
 */
function PaymentItem({
  row,
  now,
  onConfirm,
  onExtend,
}: {
  row: PaymentRow;
  now: number;
  onConfirm: (row: PaymentRow) => void;
  onExtend: (row: PaymentRow) => void;
}) {
  const overdue = isOverdue(row, now);
  const lotLabel =
    row.lotNumber === undefined
      ? row.lotTitle
      : `Lot ${String(row.lotNumber)} · ${row.lotTitle}`;
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        <Link
          to={`/auction/${row.lotId}`}
          className="block break-words text-sm font-semibold hover:underline"
        >
          {lotLabel}
        </Link>
        <p className="break-words text-sm text-muted-foreground">
          {row.buyerName ?? row.buyerId}
        </p>
        <div className="flex items-center gap-1">
          <span className="num font-mono text-sm">{row.reference}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label={`Copy reference ${row.reference}`}
            onClick={() => {
              void copyReference(row.reference);
            }}
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Pay by {formatSastDate(row.payBy)}
          {overdue && (
            <span className="ml-2 font-semibold text-destructive">Overdue</span>
          )}
        </p>
        {row.paidClaimedAt !== undefined && (
          <p className="text-xs text-muted-foreground">
            Claimed {formatSastDate(row.paidClaimedAt)}
          </p>
        )}
        {row.confirmedAt !== undefined && (
          <p className="text-xs text-muted-foreground">
            Confirmed {formatSastDate(row.confirmedAt)}
            {row.confirmedByDeposit && " by deposit"}
          </p>
        )}
      </div>
      <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end">
        <div className="sm:text-right">
          <p className="num whitespace-nowrap text-base font-bold">
            {formatRand(row.amountDue)}
          </p>
          {row.depositCredit > 0 && (
            <p className="whitespace-nowrap text-xs text-muted-foreground">
              {formatRand(row.depositCredit)} deposit credited
            </p>
          )}
        </div>
        {row.status !== "confirmed" && (
          <div className="flex flex-col items-end gap-2">
            <Button
              size="sm"
              className="min-h-11 sm:min-h-8"
              onClick={() => {
                onConfirm(row);
              }}
            >
              Confirm payment
            </Button>
            {row.status === "awaiting" && (
              <Button
                size="sm"
                variant="outline"
                className="min-h-11 sm:min-h-8"
                onClick={() => {
                  onExtend(row);
                }}
              >
                Allow more time
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * Admin page for won-lot payments: a queue by status and the manual
 * "Confirm payment" step that releases the seller's collection details.
 *
 * @returns The payments page
 */
export default function AdminPayments() {
  const [params, setParams] = useSearchParams();
  const tab =
    TABS.find((entry) => entry.value === params.get("status")) ?? TABS[0];
  const status = tab.value;
  const [target, setTarget] = useState<PaymentRow | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [extendId, setExtendId] = useState<Id<"lotPayments"> | null>(null);
  const [lostRows, setLostRows] = useState(0);
  // Ticks so a payment tips into "Overdue" while the page stays open.
  const [now, setNow] = useState(() => Date.now());
  // State lags a render behind a fast double click; the ref does not.
  const inFlight = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  const list = usePaginatedQuery(
    api.admin.lotPayments.listLotPayments,
    { status },
    { initialNumItems: PAGE_SIZE }
  );
  const confirmPayment = useMutation(api.admin.lotPayments.confirmLotPayment);

  const loading = list.status === "LoadingFirstPage";

  // Another admin may confirm the row while the dialog is open: it then leaves
  // the list, and there is nothing left to confirm.
  const dialogOpen =
    target !== null &&
    list.results.some((row) => row.paymentId === target.paymentId);

  // The live row, so a change by another admin shows in the dialog, and a row
  // that is no longer awaiting closes it.
  const extendRow = list.results.find(
    (row) => row.paymentId === extendId && row.status === "awaiting"
  );
  const extendRowLost = extendId !== null && !loading && !extendRow;

  // Cleared during render, so the dialog cannot reopen if the row returns.
  // Leaving the awaiting tab closes it silently.
  if (extendRowLost) {
    setExtendId(null);
    if (status === "awaiting") setLostRows(lostRows + 1);
  }
  // Says why the dialog (and what was typed in it) went away.
  useEffect(() => {
    if (lostRows === 0) return;
    toast.info("This payment is no longer waiting for the buyer.");
  }, [lostRows]);

  const confirm = async (): Promise<void> => {
    if (!target || inFlight.current) return;
    inFlight.current = true;
    const paymentId: Id<"lotPayments"> = target.paymentId;
    setIsSaving(true);
    try {
      await confirmPayment({ paymentId });
      toast.success("Payment confirmed");
      setTarget(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't confirm the payment"));
    } finally {
      inFlight.current = false;
      setIsSaving(false);
    }
  };

  return (
    <AdminLayout title="Payments" subtitle="Won-lot payments paid by EFT">
      <div className="mb-4 max-w-full overflow-x-auto">
        <SegmentedControl
          ariaLabel="Payment status"
          value={status}
          onChange={(next) => {
            setParams({ status: next }, { replace: true });
          }}
          options={TABS}
        />
      </div>

      {loading ? (
        <div className="flex justify-center p-8">
          <LoadingIndicator />
        </div>
      ) : list.results.length === 0 ? (
        <div className="flex h-40 flex-col items-center justify-center gap-2 text-muted-foreground">
          <Banknote className="h-8 w-8 opacity-20" aria-hidden="true" />
          <p className="text-xs font-medium">{tab.empty}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {list.results.map((row) => (
            <PaymentItem
              key={row.paymentId}
              row={row}
              now={now}
              onConfirm={setTarget}
              onExtend={(payment) => {
                setExtendId(payment.paymentId);
              }}
            />
          ))}
        </ul>
      )}

      {list.status === "CanLoadMore" && (
        <div className="mt-4 flex justify-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              list.loadMore(PAGE_SIZE);
            }}
          >
            Load more
          </Button>
        </div>
      )}

      {extendRow ? (
        <ExtendPayByDialog
          key={extendRow.paymentId}
          row={extendRow}
          now={now}
          onClose={() => {
            setExtendId(null);
          }}
        />
      ) : null}

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open && !isSaving) setTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm payment</DialogTitle>
            <DialogDescription>
              {target &&
                `Confirm you received ${formatRand(target.amountDue)} with reference ${target.reference}? The buyer will see the seller's collection details.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              disabled={isSaving}
              onClick={() => {
                setTarget(null);
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={isSaving}
              onClick={() => {
                void confirm();
              }}
            >
              {isSaving && <LoadingIndicator size="sm" className="mr-2" />}
              Confirm received
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
