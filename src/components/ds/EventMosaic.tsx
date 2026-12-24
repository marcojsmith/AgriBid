import { cardSrcSet, heroSrcSet, type CardPhoto } from "@/lib/cardPhoto";
import { cn } from "@/lib/utils";

import { PhotoFrame } from "./PhotoFrame";

/** One photo in a mosaic. */
export interface MosaicPhoto {
  src: string;
  alt: string;
  /** Smaller copies of `src`, when it has them. */
  card?: CardPhoto | null;
}

interface EventMosaicProps {
  /** Up to three photos; extras are ignored. */
  photos: readonly MosaicPhoto[];
  /** Alt text for the empty state when there are no photos. */
  emptyAlt: string;
  /** The wide featured card, which draws the mosaic twice as large. */
  featured?: boolean;
  className?: string;
}

/** The mosaic's width on an event card: [media query, value, unit]. */
const CARD_WIDTHS = [
  ["(min-width: 1024px) ", 384, "px"],
  ["(min-width: 640px) ", 50, "vw"],
  ["", 100, "vw"],
] as const;

const FEATURED_WIDTHS = [
  ["(min-width: 1200px) ", 780, "px"],
  ["(min-width: 1024px) ", 66, "vw"],
  ["(min-width: 640px) ", 50, "vw"],
  ["", 100, "vw"],
] as const;

/**
 * Cells are taller than a 4:3 photo is, so covering one takes a photo this
 * fraction of the mosaic's width: the large cell of three or either of two,
 * and a small cell.
 */
const LARGE_CELL = 0.75;
const SMALL_CELL = 0.375;

/**
 * The `sizes` of a photo covering part of the mosaic.
 *
 * @param fraction - Share of the mosaic's width the photo needs
 * @param featured - Whether it is the featured card
 * @returns The `sizes` value
 */
function cellSizes(fraction: number, featured: boolean): string {
  return (featured ? FEATURED_WIDTHS : CARD_WIDTHS)
    .map(
      ([media, width, unit]) =>
        `${media}${String(Math.round(width * fraction))}${unit}`
    )
    .join(", ");
}

/**
 * A 16:9 event image: one large photo with two small ones. Falls back to one
 * photo (full frame), two photos (side by side) or the branded empty state.
 *
 * Use it on event cards and event headers. Lot photos use `PhotoFrame`.
 *
 * @param props - Component props
 * @param props.photos - Up to three photos (large first); extras are ignored
 * @param props.emptyAlt - Alt text for the empty state when there are no photos
 * @param props.featured - Pick copies for the wide featured card
 * @param props.className - Extra classes merged onto the root element
 * @returns The mosaic
 */
export function EventMosaic({
  photos,
  emptyAlt,
  featured = false,
  className,
}: EventMosaicProps) {
  const shown = photos.slice(0, 3);
  const first = shown.at(0);
  const second = shown.at(1);
  const third = shown.at(2);
  if (!first) {
    return <PhotoFrame alt={emptyAlt} ratio="16:9" className={className} />;
  }
  if (!second) {
    // Alone it fills the card, more than a copy covers on a dense phone.
    return (
      <PhotoFrame
        src={first.src}
        srcSet={heroSrcSet(first.card, first.src)}
        sizes={cellSizes(1, featured)}
        alt={first.alt}
        ratio="16:9"
        className={className}
      />
    );
  }
  return (
    <div
      data-slot="event-mosaic"
      data-count={shown.length}
      className={cn(
        "grid aspect-video gap-0.5 overflow-hidden rounded-lg",
        third ? "grid-cols-3 grid-rows-2" : "grid-cols-2",
        className
      )}
    >
      <div className={cn(third && "col-span-2 row-span-2")}>
        <PhotoFrame
          src={first.src}
          srcSet={cardSrcSet(first.card)}
          sizes={cellSizes(LARGE_CELL, featured)}
          alt={first.alt}
          fill
          className="rounded-none"
        />
      </div>
      <div>
        <PhotoFrame
          src={second.src}
          srcSet={cardSrcSet(second.card)}
          sizes={cellSizes(third ? SMALL_CELL : LARGE_CELL, featured)}
          alt={second.alt}
          fill
          className="rounded-none"
        />
      </div>
      {third ? (
        <div>
          <PhotoFrame
            src={third.src}
            srcSet={cardSrcSet(third.card)}
            sizes={cellSizes(SMALL_CELL, featured)}
            alt={third.alt}
            fill
            className="rounded-none"
          />
        </div>
      ) : null}
    </div>
  );
}
