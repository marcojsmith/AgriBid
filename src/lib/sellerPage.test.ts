import { describe, expect, it } from "vitest";

import {
  currentLotCard,
  placeLine,
  soldLine,
  statsLine,
  lotsOfSale,
  saleLinkLabel,
  type SellerCurrentLot,
} from "./sellerPage";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 23, 9, 0);

/**
 * Turns no-break spaces into plain ones, as Testing Library does.
 *
 * @param text - The text
 * @returns The text with plain spaces
 */
function plain(text: string): string {
  return text.replace(/\u00a0/g, " ");
}

/**
 * Builds a current lot with overrides.
 *
 * @param over - Fields to replace
 * @returns The lot
 */
function lot(over: Partial<SellerCurrentLot> = {}): SellerCurrentLot {
  return {
    _id: "lot1",
    make: "John Deere",
    model: "8370RT",
    title: "JD 8370RT",
    year: 2016,
    operatingHours: 0,
    location: "Wolmaransstad",
    lotNumber: 1,
    startingPrice: 2_000_000,
    currentPrice: 2_000_000,
    reserveState: "applies",
    status: "assigned",
    auctionId: "sale1",
    auctionEndTime: NOW + 51 * HOUR,
    extendedEndTime: undefined,
    images: { front: "https://img/1.jpg", additional: [] },
    ...over,
  };
}

describe("placeLine", () => {
  it("joins town and province", () => {
    expect(placeLine("Wolmaransstad", "north_west")).toBe(
      "Wolmaransstad, North West"
    );
  });

  it("shows only what is known", () => {
    expect(placeLine("Wolmaransstad", null)).toBe("Wolmaransstad");
    expect(placeLine(null, "north_west")).toBe("North West");
    expect(placeLine(null, null)).toBeNull();
  });
});

describe("statsLine", () => {
  it("reads sold count and member since", () => {
    expect(statsLine(12, Date.UTC(2025, 10, 5))).toBe(
      "12 sold · since Nov 2025"
    );
  });

  it("shows a capped sold count as 1000+", () => {
    expect(statsLine(1000, Date.UTC(2025, 10, 5), true)).toBe(
      "1000+ sold · since Nov 2025"
    );
  });

  it("drops the sold count when nothing has sold", () => {
    expect(statsLine(0, Date.UTC(2025, 10, 5))).toBe("Since Nov 2025");
  });
});

describe("soldLine", () => {
  it("reads price and date", () => {
    expect(plain(soldLine(640_000, Date.UTC(2026, 9, 27, 9)))).toBe(
      "Sold R 640 000 · Tue 27 Oct"
    );
  });

  it("drops the date when none was recorded", () => {
    expect(plain(soldLine(52_000, null))).toBe("Sold R 52 000");
  });
});

describe("currentLotCard", () => {
  it("is an open lot at its opening bid, with reserve and closing time", () => {
    const card = currentLotCard(lot(), NOW);
    expect(card.state).toBe("open");
    expect(card.price).toBe(2_000_000);
    expect(card.reserve).toBe("applies");
    expect(card.closesIn).toBe("2d 3h");
    expect(card.lot.number).toBe(1);
    expect(card.lot.title).toBe("John Deere 8370RT");
    expect(card.lot.href).toBe("/auction/lot1");
    expect(card.lot.photoSrc).toBe("https://img/1.jpg");
    expect(card.count).toBeUndefined();
  });

  it("is a current bid once the price is above the opening price", () => {
    expect(currentLotCard(lot({ currentPrice: 2_100_000 }), NOW).state).toBe(
      "current-bid"
    );
  });

  it("maps reserve not_met to the pill state", () => {
    expect(currentLotCard(lot({ reserveState: "not_met" }), NOW).reserve).toBe(
      "not-met"
    );
  });

  it("follows the extended end time when the sale was extended", () => {
    const card = currentLotCard(lot({ extendedEndTime: NOW + 2 * HOUR }), NOW);
    expect(card.closesIn).toBe("2h 0m");
  });

  it("shows no closing line once time is up", () => {
    expect(
      currentLotCard(lot({ auctionEndTime: NOW - 1 }), NOW).closesIn
    ).toBeUndefined();
  });

  it("marks a card closed when its end passes", () => {
    expect(currentLotCard(lot({ auctionEndTime: NOW + 1 }), NOW).state).toBe(
      "open"
    );
    expect(currentLotCard(lot({ auctionEndTime: NOW }), NOW).state).toBe(
      "closed"
    );
    expect(
      currentLotCard(lot({ auctionEndTime: NOW }), NOW).price
    ).toBeUndefined();
  });

  it("uses a dash for a lot with no number", () => {
    expect(currentLotCard(lot({ lotNumber: undefined }), NOW).lot.number).toBe(
      "–"
    );
  });
});

describe("saleLinkLabel", () => {
  const sale = {
    auctionId: "sale1",
    title: "Sale",
    endTime: NOW + HOUR,
    lotCount: 3,
    capped: false,
  };

  it("counts the lots", () => {
    expect(saleLinkLabel(sale)).toBe("View all 3 lots");
    expect(saleLinkLabel({ ...sale, lotCount: 1 })).toBe("View all 1 lot");
  });

  it("drops the count when the sale was capped", () => {
    expect(saleLinkLabel({ ...sale, capped: true })).toBe("See the sale");
  });
});

describe("lotsOfSale", () => {
  it("keeps the lots of one sale in order", () => {
    const lots = [
      lot({ _id: "a", auctionId: "s1" }),
      lot({ _id: "b", auctionId: "s2" }),
      lot({ _id: "c", auctionId: "s1" }),
    ];
    expect(lotsOfSale(lots, "s1").map((l) => l._id)).toEqual(["a", "c"]);
  });
});
