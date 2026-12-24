import type { ComponentProps } from "react";
import { Link } from "react-router-dom";

import { Banner } from "@/components/ds/Banner";
import { BidPanel, type PanelEligibility } from "@/components/ds/BidPanel";
import { CostBox } from "@/components/ds/CostBox";
import { DepositLines } from "@/components/ds/DepositLines";
import { Money } from "@/components/ds/Money";
import { ReserveNote } from "@/components/ds/ReserveNote";
import type { ReserveState } from "@/components/ds/ReservePill";
import { ConsiderationActions } from "@/components/lot/ConsiderationActions";
import { Button } from "@/components/ui/button";
import type { LotBidFlow } from "@/hooks/useLotBid";
import { formatSastDate } from "@/lib/dates";
import { quickBidAmounts, type viewerState } from "@/lib/lotPage";

import type { LotDetail } from "./types";

/** Props for {@link LotBidSection}. */
interface LotBidSectionProps {
  lot: LotDetail;
  isLive: boolean;
  isUpcoming: boolean;
  isEnded: boolean;
  isSold: boolean;
  isConsidering: boolean;
  /** Closed but not settled: there is no outcome to show yet. */
  awaitingResult: boolean;
  isAuthenticated: boolean;
  /** Sign-in is loading for a browser that was signed in: no guest prompts. */
  guestHeld: boolean;
  hasBids: boolean;
  viewer: ReturnType<typeof viewerState>;
  opensAt: number | undefined;
  closesAt: number;
  extended: boolean;
  /** The viewer's position is still loading. */
  positionPending: boolean;
  reserve: ReserveState;
  premium: number;
  vatRatePct: number;
  onFeesClick: () => void;
  deposit: { amount: number; refundDays: number } | undefined;
  minimum: number;
  bid: LotBidFlow;
  registerHref: string;
  registrationHref: string;
  registrationStatusHref: string;
  eligibility: PanelEligibility;
  /** Outbid alerts need the Home Screen app on this phone. */
  installHint: boolean;
  ctaRef: ComponentProps<typeof BidPanel>["ctaRef"];
}

/**
 * The bidding or result section for the lot's current state. One component, so
 * React keeps the same DOM across state changes.
 *
 * @param props - Component props
 * @param props.lot - The lot
 * @param props.isLive - Whether the lot takes bids now
 * @param props.isUpcoming - The sale has not opened
 * @param props.isEnded - Bidding is over
 * @param props.isSold - The lot sold
 * @param props.isConsidering - The seller is deciding on the top bid
 * @param props.awaitingResult - Closed but not settled
 * @param props.isAuthenticated - Whether the viewer is signed in
 * @param props.guestHeld - Holds back guest prompts while sign-in loads
 * @param props.hasBids - At least one bid was placed
 * @param props.viewer - The viewer's position
 * @param props.opensAt - When bidding opens, if known
 * @param props.closesAt - When bidding closes
 * @param props.extended - A late bid extended the close
 * @param props.positionPending - The viewer's position is still loading
 * @param props.reserve - The reserve pill state
 * @param props.premium - Buyer's premium, as a percentage
 * @param props.vatRatePct - VAT rate, as a percentage
 * @param props.onFeesClick - Opens the fees and rules sheet
 * @param props.deposit - Deposit terms, when the deposit is on
 * @param props.minimum - The next minimum bid
 * @param props.bid - The bid flow
 * @param props.registerHref - Account creation link
 * @param props.registrationHref - Registration link
 * @param props.registrationStatusHref - Registration status link
 * @param props.eligibility - Whether the viewer may bid
 * @param props.installHint - Outbid alerts need the Home Screen app
 * @param props.ctaRef - Watched to show the phone sticky bar
 * @returns The section
 */
export function LotBidSection({
  lot,
  isLive,
  isUpcoming,
  isEnded,
  isSold,
  isConsidering,
  awaitingResult,
  isAuthenticated,
  guestHeld,
  hasBids,
  viewer,
  opensAt,
  closesAt,
  extended,
  positionPending,
  reserve,
  premium,
  vatRatePct,
  onFeesClick,
  deposit,
  minimum,
  bid,
  registerHref,
  registrationHref,
  registrationStatusHref,
  eligibility,
  installHint,
  ctaRef,
}: LotBidSectionProps) {
  // The server only sends the reserve to the seller and admins, who may decide.
  const canDecide = lot.isSeller || lot.reservePrice !== undefined;
  const decideBy =
    lot.considerationDeadline !== undefined
      ? formatSastDate(lot.considerationDeadline)
      : undefined;
  const quick = quickBidAmounts(minimum, lot.minIncrement);

  return isLive && lot.isSeller ? (
    <section aria-label="Bidding" className="flex flex-col gap-3">
      <Money
        amount={lot.currentPrice}
        label={hasBids ? "Current bid" : "Opening bid"}
        display
      />
      <p className="text-body">
        This is your lot. Sellers can't bid on their own lots.
      </p>
    </section>
  ) : isLive ? (
    <div className="scroll-mt-20">
      <BidPanel
        id="bidding-panel"
        viewer={viewer}
        price={lot.currentPrice}
        bidCount={lot.bidCount}
        watchers={lot.watcherCount}
        closesAt={closesAt}
        extended={extended}
        positionPending={positionPending}
        guestHeld={guestHeld}
        reserve={reserve}
        cost={{
          bid: minimum,
          premiumPct: premium,
          fixedFees: lot.buyerFixedFees,
          vatRatePct,
          onFeesClick: () => {
            onFeesClick();
          },
        }}
        deposit={deposit}
        minimum={minimum}
        quickAmounts={quick}
        amount={bid.amount}
        onAmountChange={bid.setAmount}
        onBid={() => {
          bid.startBid();
        }}
        registerHref={registerHref}
        registrationHref={registrationHref}
        registrationStatusHref={registrationStatusHref}
        eligibility={eligibility}
        alertsNote={
          installHint
            ? "For outbid alerts on iPhone, add AgriBid to your Home Screen."
            : undefined
        }
        ctaRef={ctaRef}
      />
    </div>
  ) : isUpcoming ? (
    <section aria-label="Bidding" className="flex flex-col gap-3">
      <div>
        <Money amount={lot.startingPrice} label="Opening bid" display />
        <ReserveNote state={reserve} />
      </div>
      <p className="text-body">
        <b className="font-bold">Opens {formatSastDate(opensAt ?? 0)}</b>
      </p>
      <CostBox
        bid={lot.startingPrice}
        premiumPct={premium}
        fixedFees={lot.buyerFixedFees}
        vatRatePct={vatRatePct}
        onFeesClick={() => {
          onFeesClick();
        }}
      />
      {deposit && !isAuthenticated && !guestHeld ? (
        <DepositLines amount={deposit.amount} refundDays={deposit.refundDays} />
      ) : null}
    </section>
  ) : isConsidering ? (
    <section aria-label="Result" className="flex flex-col gap-3">
      <Money amount={lot.currentPrice} label="Top bid" display />
      <p className="text-sm text-muted-foreground">
        {String(lot.bidCount)} {lot.bidCount === 1 ? "bid" : "bids"} · Under
        consideration
      </p>
      {lot.isWinner ? (
        <Banner kind="info">
          Your bid is with the seller. They have until {decideBy} to accept.
          We&apos;ll notify you either way.
        </Banner>
      ) : null}
      {canDecide ? (
        <>
          <p className="text-body">
            {lot.isSeller
              ? "This closed below your reserve."
              : "This closed below the reserve."}{" "}
            {decideBy ? (
              <b className="font-bold">Decide by {decideBy}.</b>
            ) : null}
          </p>
          <ConsiderationActions
            lotId={lot._id}
            amount={lot.currentPrice}
            deadline={lot.considerationDeadline}
          />
        </>
      ) : null}
      <Button asChild variant="outline" className="w-full">
        <Link to="/auctions">See current sales</Link>
      </Button>
    </section>
  ) : isEnded ? (
    <section aria-label="Result" className="flex flex-col gap-3">
      {awaitingResult ? (
        <Banner kind="info">Bidding closed. Result coming.</Banner>
      ) : null}
      {isSold && lot.isWinner ? (
        <Banner kind="ok">You won this lot</Banner>
      ) : null}
      {isSold || hasBids ? (
        <Money
          amount={lot.currentPrice}
          label={isSold ? "Sold for" : "Highest bid"}
          display
        />
      ) : (
        <p className="text-body text-muted-foreground">No bids were placed.</p>
      )}
      {hasBids ? (
        <p className="text-sm text-muted-foreground">
          {String(lot.bidCount)} {lot.bidCount === 1 ? "bid" : "bids"} ·{" "}
          {String(lot.watcherCount)} watching
        </p>
      ) : null}
      <Button asChild variant="outline" className="w-full">
        <Link to="/auctions">See current sales</Link>
      </Button>
    </section>
  ) : (
    <section aria-label="Availability" className="flex flex-col gap-3">
      <Banner kind="info">This lot isn&apos;t open for bidding yet.</Banner>
      <Button asChild variant="outline" className="w-full">
        <Link to="/auctions">See current sales</Link>
      </Button>
    </section>
  );
}
