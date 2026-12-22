import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import type { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

import type { LotBidFlow } from "@/hooks/useLotBid";

import type { LotDetail } from "./types";

/** What {@link useBidFromLink} needs to decide whether to open the sheet. */
interface UseBidFromLinkInput {
  lot: LotDetail | null | undefined;
  isAuthenticated: boolean;
  bidEligibility:
    FunctionReturnType<typeof api.registration.getMyBidEligibility> | undefined;
  /** The viewer's position on the lot, `undefined` while loading. */
  leadState:
    | NonNullable<
        FunctionReturnType<typeof api.auctions.getMyLotBidState>
      >["state"]
    | undefined;
  isLive: boolean;
  minimum: number;
  startBid: LotBidFlow["startBid"];
}

/**
 * Handles the "Bid again" link on the lot page.
 *
 * @param input - The lot, the viewer and the bid flow's opener
 * @param input.lot - The lot, once loaded
 * @param input.isAuthenticated - Whether the viewer is signed in
 * @param input.bidEligibility - Whether the viewer may bid
 * @param input.leadState - The viewer's position on the lot
 * @param input.isLive - Whether the lot takes bids now
 * @param input.minimum - The next minimum bid
 * @param input.startBid - Opens the confirm sheet
 */
export function useBidFromLink({
  lot,
  isAuthenticated,
  bidEligibility,
  leadState,
  isLive,
  minimum,
  startBid,
}: UseBidFromLinkInput) {
  // A "Bid again" link (`?bid=next`) opens the confirm sheet once, at the next
  // minimum, for a signed-in buyer who may bid now. It never places a bid: the
  // sheet's own Confirm button does that. It opens only where the bid panel
  // would offer a bid: a live lot, not the seller's own, and not one the viewer
  // already leads. The link is spent once the page knows the answer, whether
  // or not the sheet opened, so a later change (an outbid, say) never opens it.
  const [searchParams, setSearchParams] = useSearchParams();
  const bidFromLink = searchParams.get("bid") === "next";
  const openedFromLink = useRef(false);
  useEffect(() => {
    if (!bidFromLink || openedFromLink.current || !isAuthenticated) return;
    if (!lot) return;
    // Wait for the lot, eligibility and bid state before deciding.
    if (bidEligibility === undefined || leadState === undefined) {
      return;
    }
    openedFromLink.current = true;
    const mayBid =
      isAuthenticated &&
      isLive &&
      bidEligibility?.kind === "ok" &&
      !lot.isSeller &&
      leadState !== "leading";
    if (mayBid) startBid(minimum);
    const next = new URLSearchParams(searchParams);
    next.delete("bid");
    setSearchParams(next, { replace: true });
  }, [
    bidFromLink,
    bidEligibility,
    isAuthenticated,
    lot,
    leadState,
    isLive,
    minimum,
    searchParams,
    setSearchParams,
    startBid,
  ]);
}
