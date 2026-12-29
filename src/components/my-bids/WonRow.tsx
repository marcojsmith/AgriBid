import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronRight, Clock, Truck } from "lucide-react";

import { PhotoFrame } from "@/components/ds/PhotoFrame";
import { SoftPill } from "@/components/ds/SoftPill";
import { cardSrcSet } from "@/lib/cardPhoto";
import { TransportQuoteSheet } from "@/components/ds/TransportQuoteSheet";
import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/useNow";
import { useVatRate } from "@/hooks/useVatRate";
import { useTransportQuote } from "@/hooks/useTransportQuote";
import { LotInvoiceLinks } from "@/components/invoices/LotInvoiceLinks";
import { formatRand } from "@/lib/currency";
import { formatSastDate, formatSastWeekday } from "@/lib/dates";
import { formatShortDay, lotMeta, ROW_PHOTO_SIZES } from "@/lib/myBids";
import { cn } from "@/lib/utils";

import {
  COLLECT_WITHIN_DAYS,
  PAYMENT_CONFIRMATION_WAIT_TEXT,
} from "../../../convex/constants";
import { isPayByOverdue } from "../../../convex/lib/sastDay";
import { CollectionCard } from "./CollectionCard";
import { PaySheet } from "./PaySheet";
import { RowBadge } from "./RowBadge";
import { Figure } from "./RowLayout";
import type { WonLotRow } from "./types";
import { WonHelp } from "./WonHelp";

type StepState = "done" | "current" | "todo";

/**
 * The Pay, We confirm, Collect steps of a won lot, each done, current or to do.
 *
 * @param props - Component props
 * @param props.row - The won lot
 * @param props.overdue - The buyer is late paying
 * @returns The ordered list
 */
function PaySteps({ row, overdue }: { row: WonLotRow; overdue: boolean }) {
  const due = formatSastWeekday(row.payBy);
  const paidAt = row.paidClaimedAt ?? row.confirmedAt;
  const steps: { title: string; sub: string; state: StepState }[] = [
    {
      title: "Pay",
      sub:
        row.status === "awaiting"
          ? overdue
            ? `Overdue. Was due ${due}`
            : `by ${due}`
          : paidAt === undefined
            ? "Reported paid"
            : formatSastDate(paidAt),
      state: row.status === "awaiting" ? "current" : "done",
    },
    {
      title: "We confirm",
      sub:
        row.status === "confirmed" && row.confirmedAt !== undefined
          ? `Received ${formatSastDate(row.confirmedAt)}`
          : PAYMENT_CONFIRMATION_WAIT_TEXT,
      state:
        row.status === "confirmed"
          ? "done"
          : row.status === "paid_claimed"
            ? "current"
            : "todo",
    },
    {
      title: "Collect",
      sub:
        row.status === "confirmed" && row.collectBy !== undefined
          ? `by ${formatShortDay(row.collectBy)}`
          : `within ${String(COLLECT_WITHIN_DAYS)} days of confirmation. The address shows then.`,
      state: row.status === "confirmed" ? "current" : "todo",
    },
  ];
  return (
    <ol aria-label="Payment steps" className="space-y-2">
      {steps.map((step, index) => (
        <li
          key={step.title}
          aria-current={step.state === "current" ? "step" : undefined}
          className="flex items-start gap-3"
        >
          <span
            aria-hidden="true"
            className={cn(
              "num flex size-7 shrink-0 items-center justify-center rounded-sm text-sm font-semibold",
              step.state === "done" && "bg-ok-soft text-ok-fg",
              step.state === "current" && "bg-btn text-btn-foreground",
              step.state === "todo" && "bg-muted text-muted-foreground"
            )}
          >
            {step.state === "done" ? (
              <Check className="size-4" />
            ) : (
              String(index + 1)
            )}
          </span>
          <div>
            <p className="text-body leading-tight font-semibold">
              {step.title}
              {step.state === "done" ? (
                <span className="sr-only"> (done)</span>
              ) : null}
            </p>
            <p className="text-sm text-muted-foreground">{step.sub}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/**
 * The money lines of a won lot: the bid, the buyer's premium, VAT, the total,
 * the deposit counted once, and what is left to pay.
 *
 * @param props - Component props
 * @param props.row - The won lot
 * @param props.vatRatePct - The VAT rate in percent, when known
 * @returns The definition list
 */
function PaySummary({
  row,
  vatRatePct,
}: {
  row: WonLotRow;
  vatRatePct: number | undefined;
}) {
  // VAT is on the premium only, never on the bid (ADR 0017).
  const vatLabel =
    vatRatePct === undefined
      ? "VAT on the premium"
      : `VAT ${String(vatRatePct)}% on the premium`;
  const lines = [
    { label: "Your bid", amount: formatRand(row.bid) },
    { label: "Buyer's premium", amount: formatRand(row.premium) },
    { label: vatLabel, amount: formatRand(row.vat) },
    { label: "Total", amount: formatRand(row.total) },
    ...(row.depositCredit > 0
      ? [
          {
            label: "Deposit paid",
            amount: `−${formatRand(row.depositCredit)}`,
          },
        ]
      : []),
  ];
  return (
    <dl className="divide-y divide-border border-y border-border text-body">
      {lines.map((line) => (
        <div
          key={line.label}
          className="flex items-baseline justify-between py-2"
        >
          <dt className="text-muted-foreground">{line.label}</dt>
          <dd className="num font-semibold">{line.amount}</dd>
        </div>
      ))}
      <div className="flex items-baseline justify-between py-2.5">
        <dt className="font-bold">
          {row.status === "paid_claimed" ? "Amount reported" : "To pay"}
        </dt>
        <dd className="num text-xl font-bold">{formatRand(row.amountDue)}</dd>
      </div>
    </dl>
  );
}

/**
 * A lot the buyer won. Unpaid: the pay summary, the three steps, "Pay by EFT"
 * (the EFT sheet with "I've paid"). Paid: the bid and total paid, the steps
 * and the collection card. Every won lot has one help link and offers
 * "Request a transport quote".
 *
 * @param props - Component props
 * @param props.row - The row from `getMyWonLots`
 * @returns The row
 */
export function WonRow({ row }: { row: WonLotRow }) {
  const [payOpen, setPayOpen] = useState(false);
  const transport = useTransportQuote(row.lotId);
  const vatRatePct = useVatRate();
  const paid = row.status === "confirmed";
  const claimed = row.status === "paid_claimed";
  const now = useNow();
  const overdue = row.status === "awaiting" && isPayByOverdue(row.payBy, now);
  const help = <WonHelp reference={row.reference} />;
  const meta = lotMeta({
    _id: row.lotId,
    title: row.title,
    year: row.year,
    location: row.location,
  });
  const label = `${row.title}${row.lotNumber === undefined ? "" : ` · Lot ${String(row.lotNumber)}`}`;

  return (
    <article
      aria-label={row.title}
      data-slot="my-bids-row"
      data-status={row.status}
      className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-3 border-b border-border py-4 md:grid-cols-[168px_minmax(0,1fr)_190px] md:gap-x-6"
    >
      <Link
        to={`/auction/${row.lotId}`}
        tabIndex={-1}
        aria-hidden="true"
        className="block self-start md:row-span-2"
      >
        <PhotoFrame
          src={row.imageUrl}
          srcSet={cardSrcSet(row.imageCard)}
          sizes={ROW_PHOTO_SIZES}
          alt=""
          ratio="4:3"
        />
      </Link>
      <div className="min-w-0 md:col-start-2 md:row-start-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {claimed ? (
            <SoftPill
              tone="outline"
              icon={Clock}
              className="whitespace-normal [&>svg]:shrink-0"
            >
              Awaiting confirmation
            </SoftPill>
          ) : (
            <RowBadge kind="won">{paid ? "Paid" : "Won"}</RowBadge>
          )}
          {row.lotNumber === undefined ? null : (
            <span className="num text-sm text-muted-foreground">
              Lot {row.lotNumber}
            </span>
          )}
        </div>
        <h3 className="mt-1 font-display text-base leading-tight font-semibold md:text-lg">
          <Link
            to={`/auction/${row.lotId}`}
            className="inline-flex min-h-11 items-center hover:underline"
          >
            {row.title}
          </Link>
        </h3>
        {meta ? (
          <p className="mt-0.5 text-sm text-muted-foreground">{meta}</p>
        ) : null}
        {!paid && row.closedAt !== undefined ? (
          <p className="mt-2 text-body">
            Closed {formatSastDate(row.closedAt)}
          </p>
        ) : null}
      </div>

      {!paid ? (
        <div className="col-span-2 md:col-span-1 md:col-start-3 md:row-start-1 md:self-end">
          <Button
            type="button"
            variant={claimed ? "outline" : "default"}
            className="w-full"
            onClick={() => {
              setPayOpen(true);
            }}
          >
            {claimed ? "Payment details" : "Pay by EFT"}
          </Button>
        </div>
      ) : null}

      <div className="col-span-2 space-y-4 md:col-span-1 md:col-start-2 md:row-start-2">
        {paid ? (
          <>
            <div className="grid grid-cols-2 gap-x-3">
              <Figure label="Won at">{formatRand(row.bid)}</Figure>
              <Figure label="Paid">{formatRand(row.total)}</Figure>
            </div>
            {row.confirmedAt === undefined ? null : (
              <p className="text-body">
                Payment received {formatSastDate(row.confirmedAt)}
              </p>
            )}
            <LotInvoiceLinks lotId={row.lotId} />
          </>
        ) : (
          <PaySummary row={row} vatRatePct={vatRatePct} />
        )}
        <PaySteps row={row} overdue={overdue} />
        {paid ? <CollectionCard lotId={row.lotId} help={help} /> : help}
      </div>

      <div className="col-span-2 md:col-span-1 md:col-start-3 md:row-start-2 md:self-end">
        <button
          type="button"
          onClick={() => {
            transport.setOpen(true);
          }}
          className="flex min-h-11 w-full items-center gap-2 border-t border-border text-left text-body font-semibold"
        >
          <Truck aria-hidden="true" className="size-4" />
          <span className="flex-1">Request a transport quote</span>
          <ChevronRight aria-hidden="true" className="size-4" />
        </button>
      </div>

      <PaySheet
        open={payOpen && row.status !== "confirmed"}
        onOpenChange={setPayOpen}
        row={row}
        claimed={row.status !== "awaiting"}
        overdue={overdue}
      />
      <TransportQuoteSheet
        {...transport.sheetProps}
        lot={{ label, place: row.location }}
      />
    </article>
  );
}
