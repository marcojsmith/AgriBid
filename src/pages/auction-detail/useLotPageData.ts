import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { useVatRate } from "@/hooks/useVatRate";
import { useDisplayedWatches } from "@/hooks/useDisplayedWatches";
import { isWatchVisible } from "@/lib/watchVisibility";

/**
 * The lot page's query subscriptions. Signed-in queries are skipped for
 * guests, and everything that needs the lot waits for it.
 *
 * @param lotId - The lot id from the URL
 * @param isAuthenticated - Whether Convex has a signed-in viewer
 * @param moreNear - Whether "More in this sale" is near the screen
 * @param historyOpen - Whether the full bid history was asked for
 * @param now - Current time for card visibility
 * @param authLoading - Whether authentication is being restored
 * @returns Each query's result, `undefined` while loading or skipped
 */
export function useLotPageData(
  lotId: Id<"lots"> | undefined,
  isAuthenticated: boolean,
  moreNear: boolean,
  historyOpen: boolean,
  now: number,
  authLoading: boolean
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
  // Only the rows the page lists; the rest once "Show all" asks for them. The
  // short list stays subscribed, so opening and closing never leave a gap.
  const recentBids = useQuery(
    api.auctions.getLotBidHistory,
    lot && lotId ? { lotId, preview: true } : "skip"
  );
  const allBids = useQuery(
    api.auctions.getLotBidHistory,
    historyOpen && lot && lotId ? { lotId } : "skip"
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
  const primaryWatches = useDisplayedWatches(
    lotId ? [lotId] : [],
    isAuthenticated && !authLoading
  );
  const watching =
    lotId && !primaryWatches.loadingIds.has(lotId)
      ? primaryWatches.watchedIds.has(lotId)
      : undefined;
  const relatedIds = (moreLots ?? [])
    .filter((row) => row._id !== lotId)
    .slice(0, 4)
    .filter((row) => isWatchVisible(row, now))
    .map((row) => row._id)
    .sort();
  const relatedWatches = useDisplayedWatches(
    relatedIds,
    isAuthenticated && !authLoading
  );

  return {
    lot,
    settings,
    vatRatePct,
    sale,
    neighbours,
    moreLots,
    history: allBids ?? recentBids,
    historyHasMore: recentBids?.hasMore ?? false,
    historyLoading: historyOpen && allBids === undefined,
    myBidState,
    bidEligibility,
    relatedWatches,
    primaryWatches,
    relatedIds,
    watching,
  };
}
