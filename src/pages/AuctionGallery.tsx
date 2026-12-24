// app/src/pages/AuctionGallery.tsx
import { useEffect, useRef, useState } from "react";
import { usePaginatedQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Helmet } from "react-helmet-async";
import { Calendar, ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LoadingPage, LoadingIndicator } from "@/components/LoadingIndicator";
import { AuctionEventCard } from "@/components/auction/AuctionEventCard";
import { useNow } from "@/hooks/useNow";
import { getEventBucket } from "@/lib/auction-utils";
import { buildTitle, buildCanonical, DEFAULT_DESCRIPTION } from "@/lib/seo";
import {
  PAGINATION_INITIAL_ITEMS,
  PAGINATION_LOAD_MORE_ITEMS,
} from "@/lib/constants";

/**
 * Public gallery of past and present auction events (scheduled sale
 * containers), each shown as a banner-image card with its title and window.
 *
 * @returns The AuctionGallery page component.
 */
export default function AuctionGallery() {
  const now = useNow();
  const [loadAfter, setLoadAfter] = useState<number | null>(null);
  const lastRequestedCount = useRef(-1);
  const {
    results: events,
    status: eventsStatus,
    loadMore,
  } = usePaginatedQuery(
    api.auctions.getPublishedAuctions,
    {},
    { initialNumItems: PAGINATION_INITIAL_ITEMS }
  );
  const visible = events.filter(
    (event) =>
      event.lotCount !== 0 ||
      event.lotCountCapped ||
      getEventBucket(event, now) !== "live"
  );
  const lookingForVisibleSales =
    (visible.length === 0 ||
      (loadAfter !== null && visible.length <= loadAfter)) &&
    (eventsStatus === "CanLoadMore" || eventsStatus === "LoadingMore");

  if (loadAfter !== null && !lookingForVisibleSales) setLoadAfter(null);

  // The raw result grows even when a page contains only filtered sales. Ask
  // once per result length, up to the end of the server's bounded feed.
  useEffect(() => {
    if (
      lookingForVisibleSales &&
      eventsStatus === "CanLoadMore" &&
      lastRequestedCount.current !== events.length
    ) {
      lastRequestedCount.current = events.length;
      loadMore(PAGINATION_LOAD_MORE_ITEMS);
    }
  }, [lookingForVisibleSales, eventsStatus, loadMore, events.length]);

  if (
    eventsStatus === "LoadingFirstPage" ||
    (lookingForVisibleSales && visible.length === 0)
  ) {
    return <LoadingPage message="Loading sales..." />;
  }

  return (
    <div className="max-w-6xl mx-auto py-6 sm:py-10 space-y-6 sm:space-y-8">
      <Helmet>
        <title>{buildTitle("Sales")}</title>
        <meta name="description" content={DEFAULT_DESCRIPTION} />
        <link rel="canonical" href={buildCanonical("/auctions")} />
      </Helmet>

      <div>
        <h1 className="text-3xl font-bold tracking-tight text-primary">
          Sales
        </h1>
        <p className="text-muted-foreground mt-1">
          Browse our scheduled and past equipment sales.
        </p>
      </div>

      {visible.length === 0 ? (
        <Card className="border border-dashed">
          <div className="text-center py-10 sm:py-20 space-y-4">
            <Calendar className="h-10 w-10 text-muted-foreground/20 mx-auto" />
            <p className="text-muted-foreground font-bold">
              No sales to show right now.
            </p>
          </div>
        </Card>
      ) : (
        <div className="space-y-6 sm:space-y-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            {visible.map((event) => (
              <AuctionEventCard
                key={event._id}
                event={event}
                headingLevel="h2"
              />
            ))}
          </div>
          {eventsStatus === "CanLoadMore" && !lookingForVisibleSales && (
            <div className="flex justify-center pt-4">
              <Button
                onClick={() => {
                  setLoadAfter(visible.length);
                }}
                variant="outline"
                className="rounded-md font-medium px-12 border gap-2 h-12 text-xs"
              >
                Load More Sales
                <ChevronDown className="h-4 w-4" />
              </Button>
            </div>
          )}
          {(eventsStatus === "LoadingMore" || lookingForVisibleSales) && (
            <div className="flex justify-center py-8">
              <LoadingIndicator />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
