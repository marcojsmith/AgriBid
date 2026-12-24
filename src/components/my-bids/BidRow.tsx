import { useEffect, useRef, type RefObject } from "react";

import { ConfirmBidSheet } from "@/components/ds/ConfirmBidSheet";
import { Button } from "@/components/ui/button";
import { useLotBid } from "@/hooks/useLotBid";
import { useNow } from "@/hooks/useNow";
import { formatRand } from "@/lib/currency";
import { formatSastDate } from "@/lib/dates";
import { confirmBreakdown, isInExtension } from "@/lib/lotPage";
import { bidRowBadge, rowClosesAt } from "@/lib/myBids";

import { ClosesLine } from "./ClosesLine";
import { RowBadge } from "./RowBadge";
import { Figure, RowLayout } from "./RowLayout";
import type { MyBidRow } from "./types";

interface BidRowProps {
  row: MyBidRow;
  /** The platform VAT rate (%); the bid button waits for it. */
  vatRatePct: number | undefined;
  /** False while the buyer's registration stops them bidding: no button. */
  canBid: boolean;
  /** Called after a bid from this row is accepted, with its title link. */
  onBidPlaced?: (returnTo: HTMLElement | null) => void;
  /** Called when this row's confirm sheet opens or closes. */
  onSheetChange?: (lotId: string, open: boolean) => void;
  /** Whether this row has just changed place, so a tap may be a mistake. */
  justMoved?: (lotId: string) => boolean;
}

/**
 * The one-tap "Bid R x" button of an outbid row and the confirm sheet behind
 * it. It reuses the lot page's bid flow (`useLotBid`, `ConfirmBidSheet`,
 * `confirmBreakdown`), so totals, errors and toasts are the same.
 *
 * @param props - Component props
 * @param props.row - The outbid row
 * @param props.vatRatePct - VAT rate in percent
 * @param props.showButton - Whether the "Bid R x" button shows (the sheet stays either way)
 * @param props.focusTarget - Where focus goes when the sheet closes
 * @param props.onPlaced - Called after an accepted bid
 * @param props.onSheetChange - Told when the sheet opens or closes
 * @param props.justMoved - Ignores a tap on a row that has just moved
 * @returns The button and sheet
 */
function BidAction({
  row,
  vatRatePct,
  showButton,
  focusTarget,
  onPlaced,
  onSheetChange,
  justMoved,
}: {
  row: MyBidRow;
  vatRatePct: number | undefined;
  /** False once the buyer leads or the lot has closed; the sheet stays. */
  showButton: boolean;
  /** Where focus goes when the sheet closes and its button is gone. */
  focusTarget: RefObject<HTMLElement | null>;
  onPlaced?: (returnTo: HTMLElement | null) => void;
  onSheetChange?: (lotId: string, open: boolean) => void;
  justMoved?: (lotId: string) => boolean;
}) {
  const bid = useLotBid({
    lotId: row._id,
    minimum: row.nextMinBid,
    window: row,
    onPlaced: () => {
      onPlaced?.(focusTarget.current);
    },
  });
  const breakdown = confirmBreakdown({
    bid: bid.confirmAmount,
    premiumFraction: row.buyerPremiumFraction,
    fixedFees: row.buyerFixedFees,
    vatRatePct: vatRatePct ?? 0,
  });
  // The list holds its order while a sheet is open. Cleanup also covers a
  // row that leaves the list with its sheet open.
  const report = useRef(onSheetChange);
  useEffect(() => {
    report.current = onSheetChange;
  });
  useEffect(() => {
    if (!bid.confirmOpen) return;
    report.current?.(row._id, true);
    return () => {
      report.current?.(row._id, false);
    };
  }, [bid.confirmOpen, row._id]);
  // The sheet's owner stays mounted while it is open, even if the row turns
  // winning or closes underneath it. When it closes and the button that
  // opened it is gone, focus moves to the row's title instead of <body>.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !bid.confirmOpen) {
      const frame = requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          focusTarget.current?.focus();
        }
      });
      wasOpen.current = false;
      return () => {
        cancelAnimationFrame(frame);
      };
    }
    wasOpen.current = bid.confirmOpen;
  }, [bid.confirmOpen, focusTarget]);
  const lotLabel = `${row.title}${row.lotNumber === undefined ? "" : ` · Lot ${String(row.lotNumber)}`}`;
  return (
    <>
      {showButton ? (
        <Button
          type="button"
          className="w-full"
          disabled={vatRatePct === undefined}
          onClick={() => {
            if (justMoved?.(row._id)) return;
            bid.startBid(row.nextMinBid);
          }}
        >
          Bid {formatRand(row.nextMinBid)}
        </Button>
      ) : null}
      <ConfirmBidSheet
        open={bid.confirmOpen}
        onOpenChange={(open) => {
          if (!open) bid.closeConfirm();
        }}
        lotLabel={lotLabel}
        breakdown={breakdown}
        onConfirm={() => {
          void bid.confirm();
        }}
        onReviseBid={bid.reviseBid}
        busy={bid.busy}
        error={bid.error}
      />
    </>
  );
}

/**
 * A lot the buyer is bidding on: open for bids (Outbid or Leading) or with
 * the seller (Under consideration). An open lot shows the buyer's bid, the
 * current bid and the closing line, with a note when the close has been
 * extended. When outbid, a one-tap "Bid R x" opens the confirm sheet. A lot
 * with the seller shows the seller's deadline.
 *
 * @param props - Component props
 * @param props.row - The row from `getMyBidsOverview`
 * @param props.vatRatePct - VAT rate in percent
 * @param props.canBid - Whether the buyer may bid right now
 * @param props.onBidPlaced - Called after a bid from this row is accepted
 * @param props.onSheetChange - Told when the confirm sheet opens or closes
 * @param props.justMoved - Whether this row has just changed place
 * @returns The row
 */
export function BidRow({
  row,
  vatRatePct,
  canBid,
  onBidPlaced,
  onSheetChange,
  justMoved,
}: BidRowProps) {
  const now = useNow(5000);
  const titleRef = useRef<HTMLAnchorElement>(null);
  const badge = bidRowBadge(row);
  const lot = {
    ...row,
    photo: row.images.front,
    photoCard: row.leadImageCard,
  };

  if (badge === "consideration") {
    return (
      <RowLayout
        label={row.title}
        lot={lot}
        badge={<RowBadge kind="consideration">Under consideration</RowBadge>}
        figures={
          <>
            <Figure label="Your bid">{formatRand(row.myHighestBid)}</Figure>
            {row.isLeadingConsideration ? (
              <Figure label="Reserve">Not met</Figure>
            ) : (
              <Figure label="Top bid">{formatRand(row.currentPrice)}</Figure>
            )}
          </>
        }
        footer={
          <p className="text-body text-muted-foreground">
            {row.isLeadingConsideration
              ? row.considerationDeadline === undefined
                ? "Your bid is with the seller. We'll notify you either way."
                : `Your bid is with the seller. They have until ${formatSastDate(row.considerationDeadline)} to accept. We'll notify you either way.`
              : "The seller is deciding on the top bid."}
          </p>
        }
      />
    );
  }

  const closesAt = rowClosesAt(row);
  return (
    <RowLayout
      label={row.title}
      lot={lot}
      badge={
        badge === "leading" ? (
          <RowBadge kind="leading">Leading</RowBadge>
        ) : (
          <RowBadge kind="outbid">Outbid</RowBadge>
        )
      }
      figures={
        <>
          <Figure label="Your bid">{formatRand(row.myHighestBid)}</Figure>
          <Figure label="Current bid">{formatRand(row.currentPrice)}</Figure>
        </>
      }
      footer={
        <>
          {closesAt === undefined ? null : <ClosesLine closesAt={closesAt} />}
          {isInExtension(row, now) ? (
            <p className="text-sm text-muted-foreground">
              Extended: a late bid restarted the 2-minute countdown.
            </p>
          ) : null}
        </>
      }
      titleRef={titleRef}
      action={
        canBid && row.status === "assigned" ? (
          <BidAction
            row={row}
            vatRatePct={vatRatePct}
            showButton={
              !row.isWinning && (closesAt === undefined || closesAt > now)
            }
            focusTarget={titleRef}
            onPlaced={onBidPlaced}
            onSheetChange={onSheetChange}
            justMoved={justMoved}
          />
        ) : null
      }
    />
  );
}
