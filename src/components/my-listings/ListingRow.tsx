import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Info,
  type LucideIcon,
} from "lucide-react";

import { PhotoFrame } from "@/components/ds/PhotoFrame";
import { ReservePill } from "@/components/ds/ReservePill";
import { SoftPill, type PillTone } from "@/components/ds/SoftPill";
import { WhatsAppGlyph } from "@/components/ds/WhatsAppButton";
import { Button } from "@/components/ui/button";
import { ClosesLine } from "@/components/my-bids/ClosesLine";
import { formatRand } from "@/lib/currency";
import { formatSastDate } from "@/lib/dates";
import {
  LISTINGS_PATH,
  continueHref,
  draftLine,
  priceLine,
  relistHref,
  rowPill,
  saleLine,
  saleStateOf,
  type ListingRow as Row,
  type RowPill,
} from "@/lib/myListings";
import { cn } from "@/lib/utils";

/** An underlined text action (View lot, Withdraw, Sale details): 44px tall. */
export const TEXT_ACTION =
  "inline-flex min-h-11 items-center text-body font-semibold text-primary underline underline-offset-4 hover:no-underline";

interface ListingRowProps {
  row: Row;
  /** Current time (ms), for live or scheduled. */
  now: number;
  /** Rows shown without group headings wear every pill. */
  flat: boolean;
  /** The admin's photo minimum ("2 of 8 photos"). */
  minPhotos: number;
  /** The AgriBid WhatsApp number (Business info); relist hides without it. */
  whatsapp: string | null | undefined;
  /** Make this row's action the filled one (the lot just withdrawn or sent). */
  emphasis?: boolean;
  /** Opens the withdraw sheet for a lot waiting for approval. */
  onWithdraw: (row: Row) => void;
}

/**
 * The tone and icon of a pill.
 *
 * @param kind - The pill kind
 * @returns Tone and icon
 */
function pillLook(kind: RowPill["kind"]): { tone: PillTone; icon: LucideIcon } {
  switch (kind) {
    case "consideration":
    case "scheduled":
    case "closed":
      return { tone: "outline", icon: Clock };
    case "draft":
      return { tone: "outline", icon: FileText };
    case "approved":
      return { tone: "outline", icon: CheckCircle2 };
    case "not_approved":
      return { tone: "warn", icon: AlertTriangle };
    case "waiting":
    case "awaiting_payment":
    case "payment_checking":
      return { tone: "warn", icon: Clock };
    case "buyer_paid":
      return { tone: "ok", icon: CheckCircle2 };
    case "sold":
      return { tone: "sold", icon: CheckCircle2 };
    case "unsold":
    case "reserve":
      return { tone: "passed", icon: Info };
  }
}

/**
 * The pill element of a row.
 *
 * @param props - Component props
 * @param props.row - The row
 * @param props.pill - What the pill says
 * @returns The pill
 */
function Pill({ row, pill }: { row: Row; pill: RowPill }) {
  if (pill.kind === "reserve") {
    const state =
      row.reserveState === "not_met"
        ? "not-met"
        : row.reserveState === "met"
          ? "met"
          : row.reserveState;
    return <ReservePill state={state} />;
  }
  const { tone, icon } = pillLook(pill.kind);
  return (
    <SoftPill tone={tone} icon={icon}>
      {pill.label}
    </SoftPill>
  );
}

/**
 * A label and a bold amount: "Top bid R 138 000".
 *
 * @param props - Component props
 * @param props.label - The label
 * @param props.amount - The amount in rand
 * @returns The line
 */
function Figure({ label, amount }: { label: string; amount: number }) {
  return (
    <p className="text-body">
      {label}{" "}
      <span className="num text-lg leading-tight font-bold">
        {formatRand(amount)}
      </span>
    </p>
  );
}

/**
 * The sub-line under a title: the sale, the draft's photos, the prices or
 * "Waiting for a sale", depending on the group.
 *
 * @param row - The row
 * @param minPhotos - The photo minimum
 * @returns The line, or null
 */
function metaOf(row: Row, minPhotos: number): string | null {
  switch (row.status) {
    case "assigned":
      return saleLine(row);
    case "draft":
      return draftLine(row, minPhotos);
    case "pending_review":
      return priceLine(row);
    case "approved":
      return "Waiting for a sale";
    case "rejected":
      return null;
    case "under_consideration":
    case "sold":
    case "unsold":
      return row.auctionTitle ?? null;
  }
}

/**
 * The middle column: what is happening in the sale.
 *
 * @param row - The row
 * @param now - Current time (ms)
 * @returns The content, or null
 */
function activityOf(row: Row, now: number): ReactNode {
  switch (row.status) {
    case "under_consideration":
      return (
        <>
          <Figure label="Top bid" amount={row.currentPrice} />
          {row.considerationDeadline !== undefined ? (
            <p className="flex items-center gap-1.5 text-body text-warn-fg">
              <Clock aria-hidden="true" className="size-4 shrink-0" />
              <span>
                Decide by{" "}
                <span className="font-semibold">
                  {formatSastDate(row.considerationDeadline)}
                </span>
              </span>
            </p>
          ) : null}
        </>
      );
    case "rejected":
      // The reviewer's reason keeps its line breaks (Sell does the same).
      return (
        <p className="text-body break-words whitespace-pre-wrap">
          {row.rejectionReason ??
            "AgriBid didn't approve this lot. Edit it and send it again."}
        </p>
      );
    case "assigned": {
      const state = saleStateOf(row, now);
      if (state === "scheduled") {
        return row.opensAt !== undefined ? (
          <p className="text-body">Opens {formatSastDate(row.opensAt)}</p>
        ) : null;
      }
      return (
        <>
          <Figure
            label={row.bidCount > 0 ? "Current bid" : "Opening bid"}
            amount={row.bidCount > 0 ? row.currentPrice : row.startingPrice}
          />
          {state === "live" && row.closesAt !== undefined ? (
            <ClosesLine closesAt={row.closesAt} />
          ) : row.closesAt !== undefined ? (
            <p className="text-body">
              Closed {formatSastDate(row.closesAt)}. The result follows soon.
            </p>
          ) : null}
          <p className="num text-sm text-muted-foreground">
            {row.bidCount === 1 ? "1 bid" : `${String(row.bidCount)} bids`} ·{" "}
            {String(row.watcherCount)} watching
          </p>
        </>
      );
    }
    case "sold": {
      const payment = row.payment;
      const collection =
        payment?.collectionAt !== undefined
          ? "Collection arranged"
          : payment?.status === "confirmed"
            ? "Ready to arrange"
            : payment?.status === "none"
              ? null
              : "Collection after payment";
      return (
        <>
          <Figure label="Sale price" amount={row.currentPrice} />
          {collection ? <p className="text-body">{collection}</p> : null}
        </>
      );
    }
    case "unsold":
      return row.bidCount > 0 ? (
        <Figure label="Top bid" amount={row.currentPrice} />
      ) : (
        <p className="text-body text-muted-foreground">No bids</p>
      );
    case "draft":
    case "pending_review":
    case "approved":
      return null;
  }
}

/**
 * The action column: one contextual action per row.
 *
 * @param props - The row's props
 * @param props.row - The row
 * @param props.now - Current time (ms)
 * @param props.minPhotos - The photo minimum
 * @param props.whatsapp - The AgriBid WhatsApp number
 * @param props.emphasis - Fill the button
 * @param props.onWithdraw - Opens the withdraw sheet
 * @returns The action, or null
 */
function actionOf({
  row,
  now,
  minPhotos,
  whatsapp,
  emphasis,
  onWithdraw,
}: Omit<ListingRowProps, "flat">): ReactNode {
  switch (row.status) {
    case "under_consideration":
      return (
        <Button asChild>
          <Link to={`${LISTINGS_PATH}/${row.lotId}/review`}>
            Review top bid
          </Link>
        </Button>
      );
    case "rejected":
      return row.canResubmit ? (
        <Button asChild variant="outline">
          <Link to={`/sell?edit=${row.lotId}`}>Edit and send again</Link>
        </Button>
      ) : null;
    case "draft":
      return (
        <Button asChild variant={emphasis ? "default" : "outline"}>
          <Link to={continueHref(row, minPhotos)}>Continue</Link>
        </Button>
      );
    case "assigned":
      return saleStateOf(row, now) === "scheduled" ? null : (
        <Link to={`/auction/${row.lotId}`} className={TEXT_ACTION}>
          View lot
        </Link>
      );
    case "pending_review":
      return (
        <button
          type="button"
          className={TEXT_ACTION}
          onClick={() => {
            onWithdraw(row);
          }}
        >
          Withdraw
        </button>
      );
    case "sold":
      return (
        <Link to={`${LISTINGS_PATH}/${row.lotId}/sale`} className={TEXT_ACTION}>
          Sale details
        </Link>
      );
    case "unsold": {
      const href = relistHref(whatsapp, row);
      return href ? (
        <Button asChild variant="outline">
          <a href={href} target="_blank" rel="noopener noreferrer">
            <WhatsAppGlyph className="size-6" />
            Relist
          </a>
        </Button>
      ) : null;
    }
    case "approved":
      return null;
  }
}

/**
 * One lot on My listings. Phone: a 96px photo beside the title, sub-line,
 * pill, what is happening and one action. From `lg`: three columns (Lot,
 * Sale activity, Action), matching the table header the page shows in a flat
 * list.
 *
 * @param props - Component props
 * @param props.row - The lot
 * @param props.now - Current time (ms)
 * @param props.flat - Whether rows are shown without group headings
 * @param props.minPhotos - The photo minimum
 * @param props.whatsapp - The AgriBid WhatsApp number
 * @param props.emphasis - Fill the row's button
 * @param props.onWithdraw - Opens the withdraw sheet
 * @returns The row
 */
export function ListingRow(props: ListingRowProps) {
  const { row, now, flat, minPhotos } = props;
  const pill = rowPill(row, now, flat);
  const meta = metaOf(row, minPhotos);
  const activity = activityOf(row, now);
  const action = actionOf(props);
  return (
    <article
      aria-label={row.title}
      data-slot="listing-row"
      data-status={row.status}
      className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 border-b border-border py-4 lg:grid-cols-[96px_minmax(0,5fr)_minmax(0,4fr)_minmax(0,2fr)] lg:items-center lg:gap-x-4"
    >
      <PhotoFrame
        src={row.photo}
        alt=""
        ratio="4:3"
        className="self-start lg:self-center"
      />
      {/* One column beside the photo on a phone; from lg its three parts
          become the Lot, Sale activity and Action columns. */}
      <div className="min-w-0 lg:contents">
        <div className="min-w-0 space-y-1 lg:col-start-2">
          <h3 className="font-display text-lead leading-tight font-semibold">
            {row.title}
          </h3>
          {meta ? (
            <p className="text-sm text-muted-foreground">{meta}</p>
          ) : null}
          {pill ? <Pill row={row} pill={pill} /> : null}
        </div>
        <div
          className={cn(
            "min-w-0 space-y-1 lg:col-start-3 lg:mt-0",
            activity ? "mt-2" : "hidden lg:block"
          )}
        >
          {activity}
        </div>
        {action ? (
          <div className="mt-3 lg:col-start-4 lg:mt-0">{action}</div>
        ) : null}
      </div>
    </article>
  );
}
