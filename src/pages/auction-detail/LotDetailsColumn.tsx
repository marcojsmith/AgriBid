import type { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

import { FeeBreakdown } from "@/components/auction/FeeBreakdown";
import { BidHistory, type BidHistoryRow } from "@/components/ds/BidHistory";
import {
  ConditionSection,
  IfYouWinSection,
  LotSection,
  SpecsSection,
  ViewCollect,
} from "@/components/lot/LotSections";
import type { telLink } from "@/lib/homeSales";

import { LOT_BID_PREVIEW_LIMIT } from "../../../convex/constants";
import type { LotDetail } from "./types";

/** Props for {@link LotDetailsColumn}. */
interface LotDetailsColumnProps {
  lot: LotDetail;
  history: FunctionReturnType<typeof api.auctions.getLotBidHistory> | undefined;
  /** `history` may be the short list: there are more bids than it lists. */
  historyHasMore: boolean;
  /** The full history was asked for and has not arrived yet. */
  historyLoading: boolean;
  now: number;
  historyOpen: boolean;
  onToggleHistory: () => void;
  phone: { text: string; tel: string } | undefined;
  isEnded: boolean;
  isSold: boolean;
  deposit: { amount: number; refundDays: number } | undefined;
  /** Index of the hour-meter photo, negative when there is none. */
  meterAt: number;
  onSeeMeter: (index: number) => void;
  showViewCollect: boolean;
  place: string;
  onTransportClick: () => void;
  finance: FunctionReturnType<
    typeof api.admin.platformSettings.getPlatformSettings
  >["financeContact"];
  financeTel: ReturnType<typeof telLink>;
}

/**
 * Bid history, condition, "If you win", specs, "View & collect" (phones) and
 * the fee breakdown of a sold lot.
 *
 * @param props - Component props
 * @param props.lot - The lot
 * @param props.history - The bid history, once loaded
 * @param props.historyHasMore - There are more bids than the short list
 * @param props.historyLoading - The full history is on its way
 * @param props.now - The current time
 * @param props.historyOpen - The full history is shown
 * @param props.onToggleHistory - Shows or hides the full history
 * @param props.phone - The business phone number, if set
 * @param props.isEnded - Bidding is over
 * @param props.isSold - The lot sold
 * @param props.deposit - Deposit terms, when the deposit is on
 * @param props.meterAt - Index of the hour-meter photo, negative when there is none
 * @param props.onSeeMeter - Opens the photo viewer at an index
 * @param props.showViewCollect - Whether to show View & collect
 * @param props.place - Where the lot stands
 * @param props.onTransportClick - Opens the transport quote sheet
 * @param props.finance - The finance contact
 * @param props.financeTel - The finance phone as a link, if valid
 * @returns The column under the gallery
 */
export function LotDetailsColumn({
  lot,
  history,
  historyHasMore,
  historyLoading,
  now,
  historyOpen,
  onToggleHistory,
  phone,
  isEnded,
  isSold,
  deposit,
  meterAt,
  onSeeMeter,
  showViewCollect,
  place,
  onTransportClick,
  finance,
  financeTel,
}: LotDetailsColumnProps) {
  const historyRows: BidHistoryRow[] = (history?.bids ?? []).map((row) => ({
    id: row._id,
    label: row.label,
    amount: row.amount,
    timestamp: row.timestamp,
    isMine: row.isMine,
  }));

  // A closed lot with no reserve decision pending lists one bid however many it
  // counts when it was imported, so hold one row there.
  const listsOne = lot.status === "sold" || lot.status === "unsold";
  const pendingCount =
    history === undefined
      ? listsOne
        ? Math.min(lot.bidCount, 1)
        : lot.bidCount
      : undefined;

  return (
    <div className="flex min-w-0 flex-col gap-6 lg:col-start-1">
      <LotSection title="Bid history">
        <BidHistory
          rows={historyRows}
          pendingCount={pendingCount}
          hasMore={historyHasMore}
          loading={historyLoading}
          initialCount={LOT_BID_PREVIEW_LIMIT}
          total={history?.total ?? lot.bidCount}
          now={now}
          expanded={historyOpen}
          onToggle={() => {
            onToggleHistory();
          }}
        />
      </LotSection>

      <ConditionSection
        sellerNotes={lot.conditionChecklist?.notes}
        sellerLabel={lot.sellerLabel}
        sellerSlug={lot.sellerSlug}
        sellerPublicName={lot.sellerPublicName}
        reportHref={lot.conditionReportUrl}
        phone={phone}
      />

      {isEnded ? null : <IfYouWinSection deposit={deposit?.amount} />}

      <SpecsSection
        lot={lot}
        onSeeMeter={
          meterAt >= 0
            ? () => {
                onSeeMeter(meterAt);
              }
            : undefined
        }
      />

      {showViewCollect ? (
        <div className="lg:hidden">
          <ViewCollect
            place={place}
            onTransportClick={onTransportClick}
            phone={phone}
            finance={{
              name: finance.name,
              company: finance.company,
              phone: finance.phone,
              tel: financeTel,
            }}
          />
        </div>
      ) : null}

      {isSold && (lot.isWinner || lot.isSeller) ? (
        <FeeBreakdown
          lotId={lot._id}
          isWinner={lot.isWinner}
          isSeller={lot.isSeller}
          hammerPrice={lot.currentPrice}
        />
      ) : null}
    </div>
  );
}
