import type { FunctionReturnType } from "convex/server";
import type { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import type { ListingCounts, ListingRow } from "@/lib/myListings";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Sale details from `sellerSales.getMySaleDetails`. */
export type SaleDetailsFixture = NonNullable<
  FunctionReturnType<typeof api.sellerSales.getMySaleDetails>
>;

/**
 * A typed lot id for fixtures.
 *
 * @param name - A readable name
 * @returns An id that is only valid in fixtures
 */
export function listingLotId(name: string): Id<"lots"> {
  return `lot_${name}` as Id<"lots">;
}

/**
 * A My listings row with neutral defaults (a draft). Pass overrides for the
 * state you need.
 *
 * @param overrides - Fields to replace
 * @returns The row
 */
export function makeListingRow(
  overrides: Partial<ListingRow> = {}
): ListingRow {
  return {
    lotId: listingLotId("row"),
    title: "Case JX45T",
    status: "draft",
    photo: null,
    currentPrice: 0,
    startingPrice: 0,
    reservePrice: 0,
    reserveState: "none",
    bidCount: 0,
    watcherCount: 0,
    canResubmit: false,
    photoCount: 2,
    ...overrides,
  };
}

/**
 * The eleven lots of the mockup board ("phone-all"), relative to `now`: a
 * decision, a returned lot, a draft, two live lots, a scheduled lot, one
 * waiting for approval, one approved, two sold and one unsold.
 *
 * @param now - The clock (ms)
 * @param photo - Photo URL for every row
 * @returns The rows in page order
 */
export function mockupRows(now: number, photo: string | null): ListingRow[] {
  return [
    makeListingRow({
      lotId: listingLotId("jx110"),
      title: "Case JX 110 4x4",
      status: "under_consideration",
      photo,
      auctionTitle: "Tractor & TLB Clearance",
      auctionStatus: "closed",
      currentPrice: 138_000,
      reservePrice: 141_000,
      reserveState: "not_met",
      bidCount: 6,
      considerationDeadline: now + 26 * HOUR,
    }),
    makeListingRow({
      lotId: listingLotId("landini135"),
      title: "Landini Landpower 135",
      status: "rejected",
      photo,
      rejectionReason: "Replace the blurred hour-meter photo.",
      canResubmit: true,
      photoCount: 8,
    }),
    makeListingRow({
      lotId: listingLotId("jx45t"),
      title: "Case JX45T",
      status: "draft",
      photo,
      photoCount: 2,
      savedAt: now - 38 * HOUR,
    }),
    makeListingRow({
      lotId: listingLotId("jd8335"),
      title: "John Deere 8335R",
      status: "assigned",
      photo,
      lotNumber: 2,
      auctionTitle: "Year End Auction",
      auctionStatus: "published",
      opensAt: now - DAY,
      closesAt: now + 2.5 * HOUR,
      currentPrice: 612_000,
      reservePrice: 600_000,
      reserveState: "met",
      bidCount: 7,
      watcherCount: 11,
    }),
    makeListingRow({
      lotId: listingLotId("jd8370"),
      title: "John Deere 8370RT",
      status: "assigned",
      photo,
      lotNumber: 1,
      auctionTitle: "Year End Auction",
      auctionStatus: "published",
      opensAt: now - DAY,
      closesAt: now + 2.5 * HOUR,
      currentPrice: 2_025_000,
      reservePrice: 2_200_000,
      reserveState: "not_met",
      bidCount: 5,
      watcherCount: 24,
    }),
    makeListingRow({
      lotId: listingLotId("trailer"),
      title: "Trailer",
      status: "assigned",
      photo,
      auctionTitle: "December Equipment Sale",
      auctionStatus: "draft",
      opensAt: now + 6 * DAY,
      closesAt: now + 8 * DAY,
      startingPrice: 40_000,
    }),
    makeListingRow({
      lotId: listingLotId("t6070"),
      title: "New Holland T6070",
      status: "pending_review",
      photo,
      startingPrice: 400_000,
      reservePrice: 450_000,
      reserveState: "applies",
      photoCount: 8,
    }),
    makeListingRow({
      lotId: listingLotId("solis75"),
      title: "Landini Solis 75",
      status: "approved",
      photo,
      photoCount: 8,
    }),
    makeListingRow({
      lotId: listingLotId("jd1140"),
      title: "John Deere 1140",
      status: "sold",
      photo,
      auctionTitle: "Tractor & TLB Clearance",
      currentPrice: 52_000,
      bidCount: 9,
      payment: { status: "confirmed", collectionAt: now + 2 * DAY },
    }),
    makeListingRow({
      lotId: listingLotId("revaro"),
      title: "Revaro T Rex 915 Loader",
      status: "sold",
      photo,
      auctionTitle: "Tractor & TLB Clearance",
      currentPrice: 118_000,
      bidCount: 4,
      payment: { status: "awaiting" },
    }),
    makeListingRow({
      lotId: listingLotId("bell315"),
      title: "Bell 315 TLB",
      status: "unsold",
      photo,
      currentPrice: 24_000,
      bidCount: 2,
    }),
  ];
}

/**
 * Counts for a set of rows, as `getMyListingCounts` would return them.
 *
 * @param rows - The rows
 * @param totalAll - Override the All count (the dealer frames)
 * @returns The counts
 */
export function countsFor(
  rows: readonly ListingRow[],
  totalAll?: number
): ListingCounts {
  const n = (statuses: string[]) =>
    rows.filter((row) => statuses.includes(row.status)).length;
  return {
    all: totalAll ?? rows.length,
    todo: n(["under_consideration", "rejected", "draft"]),
    progress: n(["assigned", "pending_review", "approved"]),
    closed: n(["sold", "unsold"]),
    capped: false,
  };
}

/**
 * Sale details for the mockup's John Deere 1140 (paid, collection arranged).
 *
 * @param now - The clock (ms)
 * @param photo - Photo URL
 * @param overrides - Fields to replace
 * @returns The details
 */
export function makeSaleDetails(
  now: number,
  photo: string | null,
  overrides: Partial<SaleDetailsFixture> = {}
): SaleDetailsFixture {
  return {
    lotId: listingLotId("jd1140"),
    title: "John Deere 1140",
    auctionTitle: "Tractor & TLB Clearance",
    photo,
    payout: {
      salePrice: 52_000,
      commission: 4160,
      commissionRate: 0.08,
      vatRatePct: 15,
      vat: 624,
      payout: 47_216,
    },
    payoutStatus: { kind: "pending", dueAt: now + 6 * DAY },
    buyerPayment: {
      status: "confirmed",
      payBy: now - DAY,
      confirmedAt: now - 17 * HOUR,
    },
    collection: { at: now + 2 * DAY, canRecord: true },
    ...overrides,
  };
}

/** A statement from `sellerStatements.getMyPayoutStatement`. */
export type PayoutStatementFixture = NonNullable<
  FunctionReturnType<typeof api.sellerStatements.getMyPayoutStatement>
>;

/**
 * The paid statement of the mockup's John Deere 1140.
 *
 * @param overrides - Fields to replace
 * @returns The statement
 */
export function makePayoutStatement(
  overrides: Partial<PayoutStatementFixture> = {}
): PayoutStatementFixture {
  return {
    lotId: listingLotId("jd1140"),
    title: "John Deere 1140",
    lotNumber: 14,
    saleTitle: "Tractor & TLB Clearance",
    sellerName: "Karoo Boerdery",
    paymentReference: "AB-7K2M9Q",
    buyerPaymentConfirmedAt: Date.parse("2026-12-11T09:14:00+02:00"),
    dueAt: Date.parse("2026-12-18T09:14:00+02:00"),
    status: "paid",
    paidAt: Date.parse("2026-12-16T12:00:00+02:00"),
    transferReference: "EFT-7781",
    salePrice: 52_000,
    commission: 4160,
    commissionRate: 0.08,
    vatRatePct: 15,
    vat: 624,
    payout: 47_216,
    lines: [{ name: "Auction Seller Commission", rate: 0.08, amount: 4160 }],
    ...overrides,
  };
}
