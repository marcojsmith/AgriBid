// app/src/components/admin/ModerationCard.tsx
import { Clock } from "lucide-react";
import { useState } from "react";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { normalizeAuctionImages } from "@/lib/auction-utils";
import { cardSrcSet } from "@/lib/cardPhoto";
import { formatCurrency } from "@/lib/currency";
import type { AdminLotSummary } from "@/types/auction";

import { ConditionItem } from "./ConditionItem";

/**
 * Renders a moderation card for a single auction with a link to the lot review flow.
 *
 * @param root0 - Component props
 * @param root0.auction - Auction document providing images, year, title, make, location, startingPrice, and conditionChecklist
 * @param root0.onReview - Opens the lot review screen.
 * @returns The moderation card React element
 */
export function ModerationCard({
  auction,
  onReview,
}: {
  auction: AdminLotSummary;
  onReview: () => void;
}) {
  const images = normalizeAuctionImages(auction.images);
  const offered = cardSrcSet(auction.leadImageCard);
  const [failedCopies, setFailedCopies] = useState<string | undefined>();
  const copies = failedCopies === offered ? undefined : offered;
  return (
    <Card className="p-5 border hover:border-primary/40 transition-all bg-card/40 backdrop-blur-md group">
      <div className="flex flex-col md:flex-row gap-8">
        <div className="w-full md:w-56 h-40 bg-muted rounded-md border relative overflow-hidden shrink-0">
          {images.front ? (
            <img
              src={images.front}
              srcSet={copies}
              sizes={copies ? "(min-width: 768px) 224px, 100vw" : undefined}
              loading="lazy"
              decoding="async"
              onError={() => {
                if (copies) setFailedCopies(copies);
              }}
              className="absolute inset-0 w-full h-full object-cover"
              alt={`${auction.title} - front view`}
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              <Clock className="h-8 w-8 text-muted-foreground/20" />
            </div>
          )}
          <div className="absolute top-2 left-2 px-2 py-0.5 bg-scrim/70 text-scrim-foreground text-xs font-medium rounded-md backdrop-blur-sm border border-border/10">
            {auction.year}
          </div>
        </div>

        <div className="flex-1 space-y-4">
          <div className="flex justify-between">
            <div>
              <h3 className="text-xl font-semibold tracking-tight group-hover:text-primary transition-colors">
                {auction.title}
              </h3>
              <div className="flex gap-2 mt-1">
                <Badge
                  variant="outline"
                  className="font-medium border-primary/20 bg-primary/5 text-primary py-0 h-6 text-xs"
                >
                  {auction.categoryName || "Unknown"}
                </Badge>
                <Badge
                  variant="outline"
                  className="font-medium border py-0 h-6"
                >
                  {auction.make}
                </Badge>
                <Badge
                  variant="outline"
                  className="font-medium border py-0 h-6 text-xs"
                >
                  {auction.location}
                </Badge>
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs font-medium text-muted-foreground">
                Starting At
              </p>
              <p className="text-xl font-bold text-primary">
                {formatCurrency(auction.startingPrice)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 p-3 sm:grid-cols-4 bg-muted/20 rounded-md border border-dashed">
            <ConditionItem
              label="Engine"
              value={auction.conditionChecklist?.engine}
            />
            <ConditionItem
              label="Hydraulics"
              value={auction.conditionChecklist?.hydraulics}
            />
            <ConditionItem
              label="Tires"
              value={auction.conditionChecklist?.tires}
            />
            <ConditionItem
              label="History"
              value={auction.conditionChecklist?.serviceHistory}
            />
          </div>
        </div>

        <div className="flex flex-col gap-2 justify-center shrink-0 w-full md:w-auto">
          <Button
            onClick={onReview}
            variant="ghost"
            className="h-10 px-6 rounded-md font-medium text-xs opacity-60 hover:opacity-100"
          >
            Review
          </Button>
        </div>
      </div>
    </Card>
  );
}
