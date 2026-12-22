import { describe, expect, it } from "vitest";

import type { LotSummary } from "@/types/auction";

import { searchGridLot } from "./searchLots";

/**
 * A search result with the fields the mapper reads.
 *
 * @param over - Fields to override
 * @returns The row
 */
const row = (over: Partial<LotSummary> = {}) =>
  ({
    _id: "l1",
    title: "Tractor",
    make: "John Deere",
    model: "",
    year: 2016,
    operatingHours: 4850,
    location: "Malmesbury",
    lotNumber: 3,
    startingPrice: 100,
    currentPrice: 150,
    reserveState: "met",
    watchers: 2,
    bids: 4,
    status: "assigned",
    auctionStatus: "published",
    auctionStartTime: 10,
    auctionEndTime: 20,
    leadImageUrl: "https://img/x.jpg",
    ...over,
  }) as LotSummary;

describe("searchGridLot", () => {
  it("carries the card facts across", () => {
    expect(searchGridLot(row())).toEqual({
      _id: "l1",
      title: "Tractor",
      make: "John Deere",
      model: "",
      year: 2016,
      operatingHours: 4850,
      location: "Malmesbury",
      lotNumber: 3,
      startingPrice: 100,
      currentPrice: 150,
      reserveState: "met",
      watchers: 2,
      bids: 4,
      effectiveEndTime: 20,
      opensAt: 10,
      leadImageUrl: "https://img/x.jpg",
      status: "assigned",
    });
  });

  it("uses the soft-close end when there is one", () => {
    expect(searchGridLot(row({ extendedEndTime: 30 })).effectiveEndTime).toBe(
      30
    );
  });

  it("counts a lot of a closed sale, or with no known end, as closed", () => {
    expect(
      searchGridLot(row({ auctionStatus: "closed" })).effectiveEndTime
    ).toBe(0);
    expect(
      searchGridLot(row({ auctionEndTime: undefined })).effectiveEndTime
    ).toBe(0);
  });

  it("keeps a final outcome and treats anything else as assigned", () => {
    for (const status of ["sold", "unsold", "under_consideration"] as const) {
      expect(searchGridLot(row({ status })).status).toBe(status);
    }
    expect(searchGridLot(row({ status: "draft" })).status).toBe("assigned");
  });
});
