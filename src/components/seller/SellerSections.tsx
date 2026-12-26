import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Flag, Star } from "lucide-react";
import type { SellerLabel } from "convex/lib/sellerLabel";

import { LotCard } from "@/components/ds/LotCard";
import { TWO_UP_GRID_SIZES } from "@/lib/cardPhoto";
import { SectionHeader } from "@/components/ds/SectionHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { formatClosesIn } from "@/lib/countdown";
import { formatSastDate, formatSastMonthYear } from "@/lib/dates";
import type { Province } from "@/lib/provinces";
import {
  currentLotCard,
  placeLine,
  soldLine,
  statsLine,
  lotsOfSale,
  saleLinkLabel,
  type SellerCurrentLot,
  type SellerCurrentSale,
} from "@/lib/sellerPage";
import { cn } from "@/lib/utils";

/** Lots shown before "View all" (the third and later hide on phones). */
const PREVIEW_LOTS = 4;
/** Sold lots shown before "Show all". */
const PREVIEW_SOLD = 3;

interface SellerHeaderProps {
  publicName: string;
  location: string | null;
  province: Province | null;
  /** "Dealer" or "Private seller" (no VAT wording; ADR 0017). */
  sellerLabel: SellerLabel;
  soldCount: number;
  /** True when more than `soldCount` have sold ("1000+"). */
  soldCountCapped?: boolean;
  memberSince: number;
  /** Hidden on the seller's own page. */
  onReport: (() => void) | null;
}

/**
 * The seller header: the public name, the report flag, "Town, Province ·
 * Private seller" (or "Dealer") and "12 sold · since Nov 2025".
 *
 * @param props - Component props
 * @param props.publicName - Business name, or first name and surname initial
 * @param props.location - Town
 * @param props.province - Province
 * @param props.sellerLabel - "Dealer" or "Private seller"
 * @param props.soldCount - Lots sold
 * @param props.soldCountCapped - Shows the count as "1000+" when true
 * @param props.memberSince - Join time (ms)
 * @param props.onReport - Opens the report sheet; null hides the flag
 * @returns The header
 */
export function SellerHeader({
  publicName,
  location,
  province,
  sellerLabel,
  soldCount,
  soldCountCapped = false,
  memberSince,
  onReport,
}: SellerHeaderProps) {
  const place = placeLine(location, province);
  return (
    <header>
      <div className="flex items-start justify-between gap-2">
        <h1 className="font-display text-title-lg leading-tight font-semibold">
          {publicName}
        </h1>
        {onReport ? (
          <button
            type="button"
            aria-label="Report this seller"
            onClick={onReport}
            className="-mt-1 -mr-2.5 flex size-11 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Flag aria-hidden="true" className="size-5" />
          </button>
        ) : null}
      </div>
      <p className="mt-1 text-base text-muted-foreground">
        {place ? <>{place} · </> : null}
        {sellerLabel}
      </p>
      <p className="num mt-1 text-base text-muted-foreground">
        {statsLine(soldCount, memberSince, soldCountCapped)}
      </p>
    </header>
  );
}

interface CurrentSalesProps {
  lots: readonly SellerCurrentLot[];
  sales: readonly SellerCurrentSale[];
  now: number;
  watchedIds: ReadonlySet<string>;
  loadingIds?: ReadonlySet<string>;
  onToggleWatch: (lotId: string) => void;
}

/**
 * "In the current sale" (or "In current sales" with more than one): one block
 * per sale, soonest end first, each with its own line (title, "Closes in ...",
 * date), its lot cards, and its own link to that sale ("View all N lots", or
 * "See the sale" when the count may be low).
 *
 * @param props - Component props
 * @param props.lots - The seller's current lots, in sale order
 * @param props.sales - The sales those lots are in
 * @param props.now - The clock (ms)
 * @param props.watchedIds - Ids of watched lots
 * @param props.loadingIds - Ids whose watch state is loading
 * @param props.onToggleWatch - Toggles a lot's heart
 * @returns The section
 */
export function CurrentSalesSection({
  lots,
  sales,
  now,
  watchedIds,
  loadingIds,
  onToggleWatch,
}: CurrentSalesProps) {
  const many = sales.length > 1;
  return (
    <section aria-labelledby="seller-current">
      <SectionHeader
        id="seller-current"
        title={many ? "In current sales" : "In the current sale"}
      />
      <div className="mt-1 space-y-8">
        {sales.map((sale) => (
          <SaleBlock
            key={sale.auctionId}
            sale={sale}
            lots={lotsOfSale(lots, sale.auctionId)}
            now={now}
            watchedIds={watchedIds}
            loadingIds={loadingIds}
            onToggleWatch={onToggleWatch}
          />
        ))}
      </div>
    </section>
  );
}

interface SaleBlockProps {
  sale: SellerCurrentSale;
  lots: readonly SellerCurrentLot[];
  now: number;
  watchedIds: ReadonlySet<string>;
  loadingIds?: ReadonlySet<string>;
  onToggleWatch: (lotId: string) => void;
}

/**
 * One sale of the seller: its line, its cards (the first four, two on phones)
 * and its link.
 *
 * @param props - Component props
 * @param props.sale - The sale
 * @param props.lots - The seller's lots in it
 * @param props.now - The clock (ms)
 * @param props.watchedIds - Ids of watched lots
 * @param props.loadingIds - Ids whose watch state is loading
 * @param props.onToggleWatch - Toggles a lot's heart
 * @returns The block
 */
function SaleBlock({
  sale,
  lots,
  now,
  watchedIds,
  loadingIds,
  onToggleWatch,
}: SaleBlockProps) {
  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">
        {sale.title} · {formatClosesIn(sale.endTime - now)} ·{" "}
        {formatSastDate(sale.endTime)}
      </p>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-6 lg:gap-x-5">
        {lots.slice(0, PREVIEW_LOTS).map((lot, index) => (
          <li
            key={lot._id}
            className={cn("flex", index >= 2 && "max-md:hidden")}
          >
            <LotCard
              {...currentLotCard(lot, now)}
              imageSizes={TWO_UP_GRID_SIZES}
              className="w-full"
              tightTitle
              watching={watchedIds.has(lot._id)}
              watchBusy={loadingIds?.has(lot._id)}
              onToggleWatch={() => {
                onToggleWatch(lot._id);
              }}
            />
          </li>
        ))}
      </ul>
      {sale.lotCount < 2 && !sale.capped ? null : (
        <Link
          to={`/auctions/${sale.auctionId}`}
          className="mt-6 inline-flex min-h-11 items-center gap-1 text-base font-semibold"
        >
          {saleLinkLabel(sale)}
          <ChevronRight aria-hidden="true" className="size-4" />
        </Link>
      )}
    </div>
  );
}

interface SoldRow {
  lotId: string;
  title: string;
  image: string | null;
  soldPrice: number;
  soldAt: number | null;
}

/**
 * Shown when there is no lot to list: nothing in a sale and no sold rows.
 *
 * @returns The line and a link to the current auctions
 */
export function NoCurrentLots() {
  return (
    <section aria-label="Lots">
      <p className="text-base text-muted-foreground">
        No lots in a sale right now
      </p>
      <Link
        to="/auctions"
        className="mt-1 inline-flex min-h-11 items-center gap-1 text-base font-semibold"
      >
        See current auctions
        <ChevronRight aria-hidden="true" className="size-4" />
      </Link>
    </section>
  );
}

interface SoldSectionProps {
  sold: readonly SoldRow[];
  /** "No lots in a sale right now" shows under the heading. */
  noCurrent: boolean;
}

/**
 * "Sold": a thumbnail list of finished lots ("Sold R 640 000 · Tue 27 Oct"),
 * three first, then "Show all N" to expand what the server returned.
 *
 * @param props - Component props
 * @param props.sold - Sold lots, newest first
 * @param props.noCurrent - Show "No lots in a sale right now"
 * @returns The section
 */
export function SoldSection({ sold, noCurrent }: SoldSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? sold : sold.slice(0, PREVIEW_SOLD);
  return (
    <section aria-labelledby="seller-sold">
      <SectionHeader id="seller-sold" title="Sold" />
      {noCurrent ? (
        <p className="mt-1 text-base text-muted-foreground">
          No lots in a sale right now
        </p>
      ) : null}
      <ul className="mt-3 border-t border-border">
        {shown.map((row) => (
          <li key={row.lotId} className="border-b border-border">
            <Link
              to={`/auction/${row.lotId}`}
              className="flex min-h-[74px] items-center gap-3 py-2"
            >
              <span
                aria-hidden="true"
                className="block h-14 w-[72px] shrink-0 overflow-hidden rounded-lg bg-muted"
              >
                {row.image ? (
                  <img
                    src={row.image}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover"
                  />
                ) : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold">
                  {row.title}
                </span>
                <span className="num block text-sm text-muted-foreground">
                  {soldLine(row.soldPrice, row.soldAt)}
                </span>
              </span>
              <ChevronRight
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
            </Link>
          </li>
        ))}
      </ul>
      {!expanded && sold.length > PREVIEW_SOLD ? (
        <button
          type="button"
          className="mt-2 inline-flex min-h-11 items-center gap-1 text-base font-semibold"
          onClick={() => {
            setExpanded(true);
          }}
        >
          Show all {String(sold.length)}
          <ChevronRight aria-hidden="true" className="size-4" />
        </button>
      ) : null}
    </section>
  );
}

/** One review as `getSellerPageReviews` returns it. */
export interface SellerReview {
  rating: number;
  comment?: string;
  createdAt: number;
  reviewerFirstName: string;
  response?: { text: string; createdAt: number };
}

interface ReviewsSectionProps {
  summary: { avgRating: number; count: number };
  reviews: readonly SellerReview[];
  /** Load the rest; null when everything is shown. */
  onShowAll: (() => void) | null;
}

/**
 * "Reviews": the rating and count, then each review as first name, month and
 * one line. Shown only when the server returns reviews (three or more).
 *
 * @param props - Component props
 * @param props.summary - Average rating and review count
 * @param props.reviews - Loaded reviews
 * @param props.onShowAll - Loads the rest; null hides the button
 * @returns The section
 */
export function ReviewsSection({
  summary,
  reviews,
  onShowAll,
}: ReviewsSectionProps) {
  return (
    <section aria-labelledby="seller-reviews">
      <SectionHeader id="seller-reviews" title="Reviews" />
      <p className="num mt-1 flex items-center gap-1.5 text-base">
        <Star
          aria-hidden="true"
          className="size-[18px] fill-warn-fg text-warn-fg"
        />
        <strong className="font-bold">{summary.avgRating.toFixed(1)}</strong>
        <span className="text-muted-foreground">
          · {String(summary.count)} {summary.count === 1 ? "review" : "reviews"}
        </span>
      </p>
      <ul className="mt-3 border-t border-border">
        {reviews.map((review) => (
          <li
            key={`${String(review.createdAt)}-${review.reviewerFirstName}`}
            className={cn(
              "border-b border-border py-3",
              // No trailing rule when About's own divider follows directly.
              !onShowAll && "last:border-b-0"
            )}
          >
            <p className="flex items-baseline gap-2">
              <span className="font-semibold">{review.reviewerFirstName}</span>
              <span className="text-sm text-muted-foreground">
                {formatSastMonthYear(review.createdAt)}
              </span>
              <span className="sr-only">
                Rated {String(review.rating)} out of 5
              </span>
            </p>
            {review.comment ? (
              <p className="text-base">{review.comment}</p>
            ) : null}
            {review.response ? (
              <p className="mt-1 text-sm text-muted-foreground">
                Seller replied: {review.response.text}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      {onShowAll ? (
        <button
          type="button"
          className="mt-2 inline-flex min-h-11 items-center gap-1 text-base font-semibold"
          onClick={onShowAll}
        >
          Show all {String(summary.count)}
          <ChevronRight aria-hidden="true" className="size-4" />
        </button>
      ) : null}
    </section>
  );
}

/**
 * "About": the moderated bio.
 *
 * @param props - Component props
 * @param props.bio - The approved bio text
 * @returns The section
 */
export function AboutSection({ bio }: { bio: string }) {
  return (
    <section
      aria-labelledby="seller-about"
      className="lg:border-t lg:border-border lg:pt-4"
    >
      <SectionHeader id="seller-about" title="About" />
      <p className="mt-1 text-base leading-relaxed whitespace-pre-line">
        {bio}
      </p>
    </section>
  );
}

/**
 * A skeleton shaped like the page, for the first load.
 *
 * @returns The placeholder
 */
export function SellerPageSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading seller"
      className="min-h-dvh space-y-6"
    >
      <div className="space-y-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-52" />
        <Skeleton className="h-4 w-40" />
      </div>
      <Skeleton className="h-6 w-48" />
      <div className="grid grid-cols-2 gap-3">
        <Skeleton className="aspect-[4/3] w-full" />
        <Skeleton className="aspect-[4/3] w-full" />
      </div>
      <div className="space-y-3">
        <Skeleton className="h-6 w-20" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    </div>
  );
}
