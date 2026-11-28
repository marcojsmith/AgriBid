import type { LotCardLot, LotCardState } from "@/components/ds/LotCard";
import type { ReserveState } from "@/components/ds/ReservePill";
import { formatRemaining } from "@/lib/countdown";
import { formatRand } from "@/lib/currency";
import { formatSastMonthYear, formatSastWeekday } from "@/lib/dates";
import { lotTitle } from "@/lib/lotTitle";
import { PROVINCE_LABELS, type Province } from "@/lib/provinces";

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
}

/** The main sale of a seller's current lots. */
export interface SellerCurrentSale {
  auctionId: string;
  title: string;
  endTime: number;
}

/** What a `LotCard` needs for one of the seller's current lots. */
export interface SellerLotCardProps {
  lot: LotCardLot;
  state: LotCardState;
  price: number;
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
 * "12 sold · since Nov 2025", or "Since Nov 2025" when nothing has sold.
 *
 * @param soldCount - Lots sold
 * @param memberSince - When the seller joined (ms)
 * @returns The line
 */
export function statsLine(soldCount: number, memberSince: number): string {
  const since = formatSastMonthYear(memberSince);
  return soldCount > 0
    ? `${String(soldCount)} sold · since ${since}`
    : `Since ${since}`;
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
  return {
    lot: {
      number: lot.lotNumber ?? "–",
      title: lotTitle(lot),
      href: `/auction/${lot._id}`,
      photoSrc: lot.images.front,
      year: lot.year,
      hours: lot.operatingHours,
      town: lot.location,
    },
    state: lot.currentPrice > lot.startingPrice ? "current-bid" : "open",
    price: lot.currentPrice,
    count: undefined,
    reserve: lot.reserveState === "not_met" ? "not-met" : lot.reserveState,
    closesIn: remaining > 0 ? formatRemaining(remaining) : undefined,
  };
}

/**
 * Where "View all N lots" goes: the sale page when every lot is in the main
 * sale, otherwise it expands the list on the page.
 *
 * @param sale - The main sale, or null
 * @param lots - The seller's current lots
 * @returns A link to the sale, or "expand"
 */
export function viewAllTarget(
  sale: SellerCurrentSale | null,
  lots: readonly SellerCurrentLot[]
): { kind: "sale"; href: string } | { kind: "expand" } {
  if (sale && lots.every((lot) => lot.auctionId === sale.auctionId)) {
    return { kind: "sale", href: `/auctions/${sale.auctionId}` };
  }
  return { kind: "expand" };
}
