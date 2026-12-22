import { LotChip } from "@/components/ds/LotChip";
import { ReservePill, type ReserveState } from "@/components/ds/ReservePill";
import { StatusPill } from "@/components/ds/StatusPill";

import type { LotDetail } from "./types";

/**
 * Lot number, reserve or outcome pill, title and key facts.
 *
 * @param props - Component props
 * @param props.lot - The lot
 * @param props.title - The lot's display title
 * @param props.keyFacts - The one-line summary, empty when unknown
 * @param props.reserve - The reserve pill state
 * @param props.isSold - The lot sold
 * @param props.isConsidering - The seller is deciding on the top bid
 * @param props.awaitingResult - Closed but not settled
 * @param props.isEnded - Bidding is over
 * @returns The title block
 */
export function LotTitleBlock({
  lot,
  title,
  keyFacts,
  reserve,
  isSold,
  isConsidering,
  awaitingResult,
  isEnded,
}: {
  lot: LotDetail;
  title: string;
  keyFacts: string;
  reserve: ReserveState;
  isSold: boolean;
  isConsidering: boolean;
  awaitingResult: boolean;
  isEnded: boolean;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {lot.lotNumber !== undefined ? (
          <LotChip number={lot.lotNumber} />
        ) : null}
        {isSold ? (
          <StatusPill outcome="sold" />
        ) : isConsidering ? (
          <StatusPill outcome="under-consideration" />
        ) : awaitingResult ? null : isEnded ? (
          <StatusPill outcome="not-sold" />
        ) : (
          <ReservePill state={reserve} />
        )}
      </div>
      <h1 className="mt-2 font-display text-title-lg leading-tight font-semibold lg:text-title-xl">
        {title}
      </h1>
      {keyFacts ? (
        <p className="mt-1 text-body text-muted-foreground">{keyFacts}</p>
      ) : null}
    </div>
  );
}
