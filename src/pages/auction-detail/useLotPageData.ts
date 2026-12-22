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
 * @returns Each query's result, `undefined` while loading or skipped
 */
export function useLotPageData(
  lotId: Id<"lots"> | undefined,
  isAuthenticated: boolean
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
    api.auctions.getPublishedAuction,
    lot?.auctionId ? { auctionId: lot.auctionId } : "skip"
  );
  const facets = useQuery(
    api.auctions.getEventFacets,
    lot?.auctionId ? { auctionId: lot.auctionId } : "skip"
  );
  const neighbours = useQuery(
    api.auctions.getLotNeighbours,
    lot && lotId ? { lotId } : "skip"
  );
  const moreLots = useQuery(
    api.auctions.getEventLots,
    lot?.auctionId
      ? { auctionId: lot.auctionId, sort: "lot_number", limit: 5 }
      : "skip"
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
    facets,
    neighbours,
    moreLots,
    history,
    myBidState,
    bidEligibility,
    watchedIds,
  };
}
