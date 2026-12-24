import type { HomeGridLot } from "@/components/home/HomeLotGrid";
import type { LotSummary } from "@/types/auction";

/** The statuses a public search result can carry besides `assigned`. */
const OUTCOMES = ["sold", "unsold", "under_consideration"] as const;

/** The fields of a result row that the card needs; both row shapes have them. */
type SearchRow = Pick<
  LotSummary,
  | "_id"
  | "title"
  | "make"
  | "model"
  | "year"
  | "operatingHours"
  | "location"
  | "lotNumber"
  | "startingPrice"
  | "currentPrice"
  | "reserveState"
  | "watchers"
  | "bids"
  | "extendedEndTime"
  | "auctionStartTime"
  | "auctionEndTime"
  | "auctionStatus"
  | "leadImageUrl"
  | "leadImageCard"
  | "status"
>;

/**
 * Maps a search result to a lot of the shared grid. The close time is the
 * lot's own (soft-close extended) end, else the sale's; a lot in a closed sale
 * or with no known end counts as closed. The server never sends lots of draft
 * sales.
 *
 * @param row - A `getActiveLots` result
 * @returns The grid lot
 */
export function searchGridLot(row: SearchRow): HomeGridLot {
  const end = row.extendedEndTime ?? row.auctionEndTime;
  return {
    _id: row._id,
    title: row.title,
    make: row.make,
    model: row.model,
    year: row.year,
    operatingHours: row.operatingHours,
    location: row.location,
    lotNumber: row.lotNumber,
    startingPrice: row.startingPrice,
    currentPrice: row.currentPrice,
    reserveState: row.reserveState,
    watchers: row.watchers,
    bids: row.bids,
    effectiveEndTime: row.auctionStatus === "closed" ? 0 : (end ?? 0),
    opensAt: row.auctionStartTime,
    leadImageUrl: row.leadImageUrl,
    leadImageCard: row.leadImageCard,
    status: OUTCOMES.find((status) => status === row.status) ?? "assigned",
  };
}
