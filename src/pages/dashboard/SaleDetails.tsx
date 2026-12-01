import { useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Check, Clock, Info, Truck, type LucideIcon } from "lucide-react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { AmountRows } from "@/components/ds/AmountRows";
import { BackLink } from "@/components/ds/LotNav";
import { BottomSheet } from "@/components/ds/BottomSheet";
import { StatusPill } from "@/components/ds/StatusPill";
import { TextField } from "@/components/ds/TextField";
import { showToast } from "@/components/ds/showToast";
import { LotHeader } from "@/components/my-listings/LotHeader";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatSastDate, formatSastWeekday } from "@/lib/dates";
import { LISTINGS_PATH, msToSastInput, sastInputToMs } from "@/lib/myListings";
import { cn, getErrorMessage } from "@/lib/utils";

type Details = NonNullable<
  FunctionReturnType<typeof api.sellerSales.getMySaleDetails>
>;

/** The colour of a status word on the right of a row. */
type Tone = "ok" | "warn" | "muted";

interface StatusRowProps {
  icon: LucideIcon;
  title: string;
  sub: ReactNode;
  status: string;
  tone: Tone;
  action?: ReactNode;
}

/**
 * One row of "Payment and collection": icon, bold title, muted sub-line, and
 * the status word on the right in its tone (with the icon, never colour
 * alone).
 *
 * @param props - Component props
 * @param props.icon - The leading icon
 * @param props.title - "Buyer payment", "Collection"
 * @param props.sub - Date or explanation
 * @param props.status - "Confirmed", "Awaiting", ...
 * @param props.tone - Colour of the status word
 * @param props.action - Optional button under the sub-line
 * @returns The row
 */
function StatusRow({
  icon: Icon,
  title,
  sub,
  status,
  tone,
  action,
}: StatusRowProps) {
  return (
    <div className="grid grid-cols-[20px_minmax(0,1fr)_auto] gap-x-2 border-b border-border py-3">
      <Icon
        aria-hidden="true"
        className={cn(
          "mt-0.5 size-4",
          tone === "ok" ? "text-ok-fg" : tone === "warn" ? "text-warn-fg" : ""
        )}
      />
      <div className="min-w-0">
        <p className="text-body font-semibold">{title}</p>
        <p className="text-sm text-muted-foreground">{sub}</p>
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
      <p
        className={cn(
          "text-body font-semibold",
          tone === "ok"
            ? "text-ok-fg"
            : tone === "warn"
              ? "text-warn-fg"
              : "text-muted-foreground"
        )}
      >
        {status}
      </p>
    </div>
  );
}

/**
 * The payout status line under the breakdown.
 *
 * @param props - Component props
 * @param props.status - The payout status
 * @param props.now - The clock (ms), to tell pending from overdue
 * @returns The line
 */
function PayoutStatus({
  status,
  now,
}: {
  status: Details["payoutStatus"];
  now: number;
}) {
  switch (status.kind) {
    case "waiting_payment":
      return (
        <p className="text-sm">
          <span className="font-semibold">Waiting for payment</span> · Payout
          within {String(status.payoutDays)} days of confirmation.
        </p>
      );
    case "pending":
      return status.dueAt < now ? (
        <p className="text-sm">
          <span className="font-semibold text-warn-fg">Overdue</span> · Was due
          by {formatSastWeekday(status.dueAt)}
        </p>
      ) : (
        <p className="text-sm">
          <span className="font-semibold">Pending</span> · Due by{" "}
          {formatSastWeekday(status.dueAt)}
        </p>
      );
    case "paid":
      return (
        <p className="text-sm">
          <span className="font-semibold text-ok-fg">Paid</span> ·{" "}
          {formatSastWeekday(status.paidAt)} · Reference {status.reference}
        </p>
      );
    case "untracked":
      return (
        <p className="text-sm text-muted-foreground">
          This older sale has no payout record here.
        </p>
      );
  }
}

/**
 * The buyer payment row.
 *
 * @param props - Component props
 * @param props.payment - The buyer payment
 * @returns The row
 */
function BuyerPaymentRow({ payment }: { payment: Details["buyerPayment"] }) {
  switch (payment.status) {
    case "confirmed":
      return (
        <StatusRow
          icon={Check}
          title="Buyer payment"
          sub={
            payment.confirmedAt === undefined
              ? "Received"
              : formatSastDate(payment.confirmedAt)
          }
          status="Confirmed"
          tone="ok"
        />
      );
    case "paid_claimed":
      return (
        <StatusRow
          icon={Clock}
          title="Buyer payment"
          sub="The buyer says they've paid. We're checking."
          status="Checking"
          tone="warn"
        />
      );
    case "awaiting":
      return (
        <StatusRow
          icon={Clock}
          title="Buyer payment"
          sub={`Due ${formatSastDate(payment.payBy)}`}
          status="Awaiting"
          tone="warn"
        />
      );
    case "none":
      return (
        <StatusRow
          icon={Info}
          title="Buyer payment"
          sub="Not recorded for this sale"
          status="Unknown"
          tone="muted"
        />
      );
  }
}

/**
 * Seller-only details of a sold lot (`/dashboard/listings/:lotId/sale`,
 * mylistings-r1 "sold"): the payout (sale price − commission − VAT on the
 * commission, no VAT line on the sale price), its status (due date once the
 * buyer's payment is confirmed, then paid with date and reference), whether
 * the buyer has paid, and the collection date the seller records.
 *
 * @returns The page
 */
export default function SaleDetails() {
  const { lotId } = useParams<{ lotId: string }>();
  const details = useQuery(
    api.sellerSales.getMySaleDetails,
    lotId ? { lotId: lotId as Id<"lots"> } : "skip"
  );
  const setCollectionDate = useMutation(api.sellerSales.setCollectionDate);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());

  const back = <BackLink to={LISTINGS_PATH}>My listings</BackLink>;
  const heading = (
    <h1 className="font-display text-title-lg leading-tight font-semibold">
      Sale details
    </h1>
  );

  if (details === undefined) {
    return (
      <div className="mx-auto max-w-form">
        {back}
        {heading}
        <div role="status" aria-label="Loading" className="mt-4 space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    );
  }
  if (details === null) {
    return (
      <div className="mx-auto max-w-form">
        {back}
        {heading}
        <p className="mt-4 text-body">We couldn&apos;t find this sale.</p>
      </div>
    );
  }

  const { payout, collection } = details;
  const commissionLabel =
    payout.commissionRate === undefined
      ? "Commission"
      : `Commission (${String(Math.round(payout.commissionRate * 1000) / 10)}%)`;

  const openEditor = () => {
    setValue(collection.at === undefined ? "" : msToSastInput(collection.at));
    setError(undefined);
    setEditing(true);
  };

  const save = async () => {
    const at = sastInputToMs(value);
    if (at === null) {
      setError("Choose a date and time.");
      return;
    }
    setBusy(true);
    try {
      await setCollectionDate({ lotId: details.lotId, collectionAt: at });
      setEditing(false);
      showToast("Collection date saved.");
    } catch (err) {
      setError(getErrorMessage(err, "Couldn't save the date. Try again."));
    } finally {
      setBusy(false);
    }
  };

  let collectionRow: ReactNode;
  if (collection.at !== undefined) {
    collectionRow = (
      <StatusRow
        icon={Truck}
        title="Collection"
        sub={formatSastDate(collection.at)}
        status="Arranged"
        tone="ok"
        action={
          <button
            type="button"
            onClick={openEditor}
            className="inline-flex min-h-11 items-center text-body font-semibold text-primary underline underline-offset-4"
          >
            Change date
          </button>
        }
      />
    );
  } else if (collection.canRecord) {
    collectionRow = (
      <StatusRow
        icon={Truck}
        title="Collection"
        sub="The buyer has your details and will contact you."
        status="Ready to arrange"
        tone="warn"
        action={
          <Button variant="outline" onClick={openEditor}>
            Add collection date
          </Button>
        }
      />
    );
  } else {
    collectionRow = (
      <StatusRow
        icon={Truck}
        title="Collection"
        sub="Details shared after payment is confirmed"
        status="Pending"
        tone="muted"
      />
    );
  }

  return (
    <div className="mx-auto max-w-form">
      {back}
      {heading}
      <LotHeader
        title={details.title}
        sub={details.auctionTitle}
        photo={details.photo}
        pill={<StatusPill outcome="sold" />}
      />

      <h2 className="mt-5 font-display text-xl leading-tight font-semibold">
        Seller payout
      </h2>
      <AmountRows
        className="mt-1"
        rows={[
          { label: "Sale price", amount: payout.salePrice },
          { label: commissionLabel, amount: payout.commission, deduct: true },
          {
            label: `VAT on commission (${String(payout.vatRatePct)}%)`,
            amount: payout.vat,
            deduct: true,
          },
        ]}
        total={{ label: "You receive", amount: payout.payout }}
      />
      <div className="mt-2 border-b border-border pb-4">
        <PayoutStatus status={details.payoutStatus} now={now} />
      </div>

      <h2 className="mt-5 font-display text-xl leading-tight font-semibold">
        Payment and collection
      </h2>
      <BuyerPaymentRow payment={details.buyerPayment} />
      {collectionRow}

      <BottomSheet
        open={editing}
        onOpenChange={(open) => {
          if (!open && !busy) setEditing(false);
        }}
        title="Collection date"
        actions={
          <>
            <Button
              variant="outline"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                setEditing(false);
              }}
            >
              Back
            </Button>
            <Button
              className="flex-1"
              disabled={busy}
              onClick={() => {
                void save();
              }}
            >
              {busy ? "Saving…" : "Save"}
            </Button>
          </>
        }
      >
        <TextField
          id="collection-at"
          type="datetime-local"
          label="When the buyer collects"
          value={value}
          onChange={setValue}
          error={error}
          className="mt-2"
        />
      </BottomSheet>
    </div>
  );
}
