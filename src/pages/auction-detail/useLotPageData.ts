import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { useVatRate } from "@/hooks/useVatRate";

/**
 * The lot page's query subscriptions. Signed-in queries are skipped for
 * guests, and everything that needs the lot waits for it.
 *
 * @param lotId - The lot id from the URL
 * @param isAuthenticated - Whether Convex has a signed-in viewer
 * @param moreNear - Whether "More in this sale" is near the screen
 * @returns Each query's result, `undefined` while loading or skipped
 */
export function useLotPageData(
  lotId: Id<"lots"> | undefined,
  isAuthenticated: boolean,
  moreNear: boolean
) {
  const lot = useQuery(
    api.auctions.queries.browse.getLotById,
    lotId ? { lotId } : "skip"
  );
  const settings = useQuery(
    api.admin.platformSettings.getPlatformSettings,
    lotId ? {} : "skip"
  );
  const vatRatePct = useVatRate();
  const sale = useQuery(
    api.auctions.getLotSaleSummary,
    lot?.auctionId ? { auctionId: lot.auctionId } : "skip"
  );
  const neighbours = useQuery(
    api.auctions.getLotNeighbours,
    lot && lotId ? { lotId } : "skip"
  );
  // Below the fold: not read until the section is near.
  const moreLots = useQuery(
    api.auctions.getMoreInSale,
    moreNear && lot?.auctionId ? { auctionId: lot.auctionId } : "skip"
  );
  const history = useQuery(
    api.auctions.getLotBidHistory,
    lot && lotId ? { lotId } : "skip"
  );
  const myBidState = useQuery(
    api.auctions.getMyLotBidState,
    lot && lotId && isAuthenticated ? { lotId } : "skip"
  );
  // Null while the profile is still being created: treated as loading.
  const bidEligibility = useQuery(
    api.registration.getMyBidEligibility,
    isAuthenticated ? {} : "skip"
  );
  const watchedIds = useQuery(
    api.watchlist.getWatchedLotIds,
    isAuthenticated ? {} : "skip"
  );

  return {
    lot,
    settings,
    vatRatePct,
    sale,
    neighbours,
    moreLots,
    history,
    myBidState,
    bidEligibility,
    watchedIds,
  };
}
