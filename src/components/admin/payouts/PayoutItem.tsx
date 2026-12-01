import { AlertTriangle, CalendarClock, Check, Clock } from "lucide-react";

import { PayoutAmountRows } from "@/components/ds/PayoutAmountRows";
import { PhotoFrame } from "@/components/ds/PhotoFrame";
import { SoftPill } from "@/components/ds/SoftPill";
import { Button } from "@/components/ui/button";
import { formatSastDate, formatSastWeekday } from "@/lib/dates";
import { dueState, dueStateLabel, type DueState } from "@/lib/payouts";

import { lotLabel, type PayoutRow } from "./payoutRow";

/**
 * The pill beside a pending payout's due date: overdue and due today in the
 * warning tone, later ones outlined. Each has an icon, so status is never
 * colour alone.
 *
 * @param props - Component props
 * @param props.state - Where the payout stands against its due date
 * @returns The pill
 */
function DuePill({ state }: { state: DueState }) {
  switch (state.kind) {
    case "overdue":
      return (
        <SoftPill tone="warn" icon={AlertTriangle}>
          {dueStateLabel(state)}
        </SoftPill>
      );
    case "today":
      return (
        <SoftPill tone="warn" icon={Clock}>
          {dueStateLabel(state)}
        </SoftPill>
      );
    case "upcoming":
      return (
        <SoftPill tone="outline" icon={CalendarClock}>
          {dueStateLabel(state)}
        </SoftPill>
      );
  }
}

interface PayoutItemProps {
  row: PayoutRow;
  /** The clock (ms), for the due pill. */
  now: number;
  /** Starts Mark paid for this payout (pending rows only). */
  onMarkPaid: (row: PayoutRow) => void;
  /** Receives the Mark paid button (null when it unmounts), to place focus. */
  markPaidRef?: (button: HTMLButtonElement | null) => void;
}

/**
 * One seller payout in Finance → Payouts (adminlots-r1): the lot, sale and
 * seller, the due date with its pill and the buyer's confirmation, the paid
 * date, reference and admin once paid, and the snapshot amounts with
 * "Seller receives" in bold. Stacks on a phone; three columns from `lg`.
 *
 * @param props - Component props
 * @param props.row - The payout
 * @param props.now - The clock (ms)
 * @param props.onMarkPaid - Called by the Mark paid button
 * @param props.markPaidRef - Receives the Mark paid button
 * @returns The list item
 */
export function PayoutItem({
  row,
  now,
  onMarkPaid,
  markPaidRef,
}: PayoutItemProps) {
  const label = lotLabel(row);
  const sub = [row.auctionTitle, row.sellerName].filter(Boolean).join(" · ");
  return (
    <li
      data-testid="payout-row"
      className="grid gap-x-8 gap-y-3 py-4 lg:grid-cols-[minmax(0,1fr)_20rem_7rem] lg:items-start"
    >
      <div className="min-w-0 space-y-1.5">
        <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
          <PhotoFrame src={row.photo} alt={row.lotTitle} />
          <div className="min-w-0">
            <p className="text-base leading-snug font-semibold break-words">
              {label}
            </p>
            <p className="text-sm break-words text-muted-foreground">{sub}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <p className="text-body font-semibold">
            Due {formatSastWeekday(row.dueAt)}
          </p>
          {row.status === "pending" ? (
            <DuePill state={dueState(row.dueAt, now)} />
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          Buyer payment confirmed {formatSastDate(row.confirmedAt)}
        </p>
        {row.status === "paid" ? (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body">
            <SoftPill tone="ok" icon={Check}>
              Paid
            </SoftPill>
            {row.paidAt === undefined ? null : (
              <span>{formatSastWeekday(row.paidAt)}</span>
            )}
            {row.paidReference ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="num font-semibold break-all">
                  {row.paidReference}
                </span>
              </>
            ) : null}
            {row.paidByName ? (
              <span className="text-sm text-muted-foreground">
                by {row.paidByName}
              </span>
            ) : null}
          </p>
        ) : null}
      </div>
      <PayoutAmountRows payout={row} totalLabel="Seller receives" />
      {row.status === "pending" ? (
        <Button
          ref={markPaidRef}
          className="min-h-11 w-full sm:w-auto sm:justify-self-end lg:self-end"
          aria-label={`Mark paid: ${label}`}
          onClick={() => {
            onMarkPaid(row);
          }}
        >
          Mark paid
        </Button>
      ) : null}
    </li>
  );
}
