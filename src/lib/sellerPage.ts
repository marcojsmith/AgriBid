import type { LotCardLot, LotCardState } from "@/components/ds/LotCard";
import type { ReserveState } from "@/components/ds/ReservePill";
import { formatRemaining } from "@/lib/countdown";
import { formatRand } from "@/lib/currency";
import { formatSastMonthYear, formatSastWeekday } from "@/lib/dates";
import { lotTitle } from "@/lib/lotTitle";
import { PROVINCE_LABELS, type Province } from "@/lib/provinces";
import type { CardPhoto } from "@/lib/cardPhoto";
import { isWatchVisible } from "@/lib/watchVisibility";

/** The lot facts the seller page reads from `getSellerPageLots`. */
export interface SellerCurrentLot {
  _id: string;
  make: string;
  model: string;
  title: string;
  year: number;
  operatingHours: number;
  location: string;
  lotNumber?: number;
  startingPrice: number;
  currentPrice: number;
  reserveState: "none" | "applies" | "met" | "not_met";
  status: string;
  auctionId?: string;
  auctionEndTime?: number;
  extendedEndTime?: number;
  images: { front?: string; additional: string[] };
  /** Card copies of the lead photo, when it has them. */
  leadImageCard?: CardPhoto;
}

/** One sale holding some of the seller's current lots. */
export interface SellerCurrentSale {
  auctionId: string;
  title: string;
  /** Effective end (extended by late bids). */
  endTime: number;
  /** The seller's lots in this sale; exact unless `capped`. */
  lotCount: number;
  /** True when lots were left out, so `lotCount` may be low. */
  capped: boolean;
}

/** What a `LotCard` needs for one of the seller's current lots. */
export interface SellerLotCardProps {
  lot: LotCardLot;
  state: LotCardState;
  price: number | undefined;
  count: undefined;
  reserve: ReserveState | undefined;
  closesIn: string | undefined;
}

/**
 * "Town, Province" from whatever is known.
 *
 * @param location - The seller's town, or null
 * @param province - The seller's province, or null
 * @returns The line, or null when neither is known
 */
export function placeLine(
  location: string | null,
  province: Province | null
): string | null {
  const parts = [location, province ? PROVINCE_LABELS[province] : null].filter(
    (part): part is string => part !== null && part !== ""
  );
  return parts.length > 0 ? parts.join(", ") : null;
}

/**
 * "12 sold · since Nov 2025" ("1000+ sold" when the count was capped), or
 * "Since Nov 2025" when nothing has sold.
 *
 * @param soldCount - Lots sold
 * @param memberSince - When the seller joined (ms)
 * @param capped - True when more than `soldCount` have sold
 * @returns The line
 */
export function statsLine(
  soldCount: number,
  memberSince: number,
  capped = false
): string {
  const since = formatSastMonthYear(memberSince);
  const sold = `${String(soldCount)}${capped ? "+" : ""}`;
  return soldCount > 0 ? `${sold} sold · since ${since}` : `Since ${since}`;
}

/**
 * "Sold R 640 000 · Tue 27 Oct", without the date when none was recorded.
 *
 * @param price - Hammer price
 * @param soldAt - Sale time (ms), or null
 * @returns The line
 */
export function soldLine(price: number, soldAt: number | null): string {
  const base = `Sold ${formatRand(price)}`;
  return soldAt === null ? base : `${base} · ${formatSastWeekday(soldAt)}`;
}

/**
 * Maps a lot of the seller's current sale to its `LotCard` props. The summary
 * carries no watcher or bid counts, so the card shows none. The closing line
 * follows the lot's own (possibly extended) end time against `now`.
 *
 * @param lot - The lot
 * @param now - The clock (ms)
 * @returns The card props
 */
export function currentLotCard(
  lot: SellerCurrentLot,
  now: number
): SellerLotCardProps {
  const end = lot.extendedEndTime ?? lot.auctionEndTime;
  const remaining = end === undefined ? 0 : end - now;
  const closed =
    end !== undefined &&
    !isWatchVisible({ status: lot.status, effectiveEndTime: end }, now);
  return {
    lot: {
      number: lot.lotNumber ?? "–",
      title: lotTitle(lot),
      href: `/auction/${lot._id}`,
      photoSrc: lot.images.front,
      photoCard: lot.leadImageCard,
      year: lot.year,
      hours: lot.operatingHours,
      town: lot.location,
    },
    state: closed
      ? "closed"
      : lot.currentPrice > lot.startingPrice
        ? "current-bid"
        : "open",
    price:
      closed && lot.currentPrice <= lot.startingPrice
        ? undefined
        : lot.currentPrice,
    count: undefined,
    reserve: lot.reserveState === "not_met" ? "not-met" : lot.reserveState,
    closesIn: remaining > 0 ? formatRemaining(remaining) : undefined,
  };
}

/**
 * The text of a sale's link to its page: "View all 3 lots", or "See the sale"
 * when lots were left out and the count may be low.
 *
 * @param sale - The sale
 * @returns The link text
 */
export function saleLinkLabel(sale: SellerCurrentSale): string {
  if (sale.capped) return "See the sale";
  return `View all ${String(sale.lotCount)} ${sale.lotCount === 1 ? "lot" : "lots"}`;
}

/**
 * The seller's lots of one sale, as they came (sale order, then lot number).
 *
 * @param lots - All the current lots
 * @param auctionId - The sale
 * @returns The lots of that sale
 */
export function lotsOfSale(
  lots: readonly SellerCurrentLot[],
  auctionId: string
): SellerCurrentLot[] {
  return lots.filter((lot) => lot.auctionId === auctionId);
}
