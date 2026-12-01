import { describe, expect, it } from "vitest";

import { makeListingRow, mockupRows } from "@/components/my-listings/fixtures";

import {
  LISTING_FILTERS,
  LISTING_SORTS,
  continueHref,
  defaultFilter,
  draftLine,
  filterCount,
  filterLabel,
  groupHeading,
  groupOf,
  groupRows,
  msToSastInput,
  parseFilter,
  parseSort,
  priceLine,
  relistHref,
  relistMessage,
  rowPill,
  saleLine,
  saleStateOf,
  sastInputToMs,
  sortLabel,
} from "./myListings";

const NOW = Date.UTC(2026, 10, 25, 6, 30); // Wed 25 Nov 2026, 08:30 SAST
const HOUR = 3_600_000;
const zero = { all: 0, todo: 0, progress: 0, closed: 0, capped: false };

describe("myListings rules", () => {
  it("labels every filter and sort", () => {
    expect(LISTING_FILTERS.map(filterLabel)).toEqual([
      "All",
      "To do",
      "In progress",
      "Closed",
    ]);
    expect(LISTING_SORTS.map(sortLabel)).toEqual([
      "Needs attention",
      "Newest first",
      "Oldest first",
    ]);
  });

  it("reads the filter and sort from the URL", () => {
    expect(parseFilter("closed")).toBe("closed");
    expect(parseFilter("nope")).toBeNull();
    expect(parseFilter(null)).toBeNull();
    expect(parseSort("newest")).toBe("newest");
    expect(parseSort("x")).toBe("attention");
    expect(parseSort(null)).toBe("attention");
  });

  it("opens on To do, else In progress, else Closed, else All", () => {
    expect(defaultFilter({ ...zero, all: 3, todo: 1, progress: 2 })).toBe(
      "todo"
    );
    expect(defaultFilter({ ...zero, all: 2, progress: 2 })).toBe("progress");
    expect(defaultFilter({ ...zero, all: 1, closed: 1 })).toBe("closed");
    expect(defaultFilter(zero)).toBe("all");
  });

  it("shows capped counts with a plus", () => {
    const counts = {
      all: 1500,
      todo: 3,
      progress: 1000,
      closed: 497,
      capped: true,
    };
    expect(filterCount(counts, "all")).toBe("1500+");
    expect(filterCount(counts, "todo")).toBe("3");
    expect(filterCount(counts, "progress")).toBe("1000+");
    expect(filterCount(counts, "closed")).toBe("497");
    expect(filterCount({ ...counts, capped: false }, "all")).toBe("1500");
  });

  it("groups rows under the mockup headings in order", () => {
    const groups = groupRows(mockupRows(NOW, null));
    expect(groups.map((g) => groupHeading(g.group))).toEqual([
      "Your decision",
      "Not approved",
      "Drafts",
      "In a sale",
      "Waiting for approval",
      "Approved",
      "Sold",
      "Unsold",
    ]);
    expect(groups.find((g) => g.group === "in_sale")?.rows).toHaveLength(3);
    expect(groupOf({ status: "pending_review" })).toBe("waiting");
  });

  it("works out live, scheduled and ended for a lot in a sale", () => {
    const base = {
      auctionStatus: "published" as const,
      opensAt: NOW - HOUR,
      closesAt: NOW + HOUR,
    };
    expect(saleStateOf(base, NOW)).toBe("live");
    expect(saleStateOf({ ...base, opensAt: NOW + HOUR }, NOW)).toBe(
      "scheduled"
    );
    expect(saleStateOf({ ...base, closesAt: NOW - 1 }, NOW)).toBe("ended");
    expect(saleStateOf({ ...base, auctionStatus: "draft" }, NOW)).toBe(
      "scheduled"
    );
    expect(saleStateOf({ ...base, auctionStatus: "closed" }, NOW)).toBe(
      "ended"
    );
    expect(saleStateOf({}, NOW)).toBe("scheduled");
  });

  it("gives pills only where they add something under a heading", () => {
    const rows = mockupRows(NOW, null);
    const grouped = rows.map((row) => rowPill(row, NOW, false)?.label ?? null);
    expect(grouped).toEqual([
      "Under consideration",
      null,
      null,
      "",
      "",
      "Scheduled",
      null,
      null,
      "Buyer paid",
      "Awaiting buyer payment",
      null,
    ]);
    const flat = rows.map((row) => rowPill(row, NOW, true)?.kind);
    expect(flat).toEqual([
      "consideration",
      "not_approved",
      "draft",
      "reserve",
      "reserve",
      "scheduled",
      "waiting",
      "approved",
      "buyer_paid",
      "awaiting_payment",
      "unsold",
    ]);
  });

  it("names the payment state of sold lots", () => {
    const sold = (payment: ReturnType<typeof makeListingRow>["payment"]) =>
      rowPill(makeListingRow({ status: "sold", payment }), NOW, false)?.label;
    expect(sold({ status: "paid_claimed" })).toBe("Payment being checked");
    expect(sold({ status: "none" })).toBe("Sold");
    expect(sold(undefined)).toBe("Sold");
    const ended = makeListingRow({
      status: "assigned",
      auctionStatus: "published",
      closesAt: NOW - 1,
    });
    expect(rowPill(ended, NOW, false)?.label).toBe("Bidding closed");
  });

  it("describes drafts, prices and the sale", () => {
    expect(draftLine({ photoCount: 2 }, 8)).toBe("2 of 8 photos");
    expect(draftLine({ photoCount: 8, savedAt: NOW }, 8)).toBe(
      "8 of 8 photos · Saved Wed 25 Nov, 08:30"
    );
    expect(draftLine({ photoCount: 10 }, 8)).toBe("10 photos");
    expect(priceLine({ startingPrice: 400_000, reservePrice: 450_000 })).toBe(
      "Opening bid R 400 000 · Reserve R 450 000"
    );
    expect(priceLine({ startingPrice: 1000, reservePrice: 0 })).toBe(
      "Opening bid R 1 000 · No reserve"
    );
    expect(saleLine({ lotNumber: 2, auctionTitle: "Year End" })).toBe(
      "Lot 2 · Year End"
    );
    expect(saleLine({ auctionTitle: "Year End" })).toBe("Year End");
    expect(saleLine({})).toBeNull();
  });

  it("continues a complete draft at Review and an unfinished one in the wizard", () => {
    expect(continueHref({ lotId: "lot_a" as never, photoCount: 8 }, 8)).toBe(
      "/sell?edit=lot_a&step=4"
    );
    expect(continueHref({ lotId: "lot_a" as never, photoCount: 3 }, 8)).toBe(
      "/sell?edit=lot_a"
    );
  });

  it("prefills the relist message with a stable reference and hides it without a number", () => {
    const row = {
      lotId: "lot_bell1" as never,
      title: "Bell 315 TLB",
      lotNumber: 4,
      auctionTitle: "Clearance",
    };
    expect(relistMessage(row)).toBe(
      "Hi AgriBid, please relist my Bell 315 TLB (Lot 4 · Clearance) in the next suitable sale. Ref lot_bell1"
    );
    // Unsold settlement clears the sale; two lots with one title still differ.
    expect(
      relistMessage({ lotId: "lot_a" as never, title: "Bell 315 TLB" })
    ).toBe(
      "Hi AgriBid, please relist my Bell 315 TLB in the next suitable sale. Ref lot_a"
    );
    expect(relistMessage({ lotId: "lot_a" as never, title: "Bell" })).not.toBe(
      relistMessage({ lotId: "lot_b" as never, title: "Bell" })
    );
    expect(
      relistHref("+27 83 700 0000", { lotId: "lot_a" as never, title: "Bell" })
    ).toBe(
      `https://wa.me/27837000000?text=${encodeURIComponent(
        "Hi AgriBid, please relist my Bell in the next suitable sale. Ref lot_a"
      )}`
    );
    expect(relistHref(null, row)).toBeUndefined();
    expect(relistHref("", row)).toBeUndefined();
  });

  it("reads and writes date-time inputs in South African time", () => {
    const ms = sastInputToMs("2026-11-27T10:00");
    expect(ms).toBe(Date.UTC(2026, 10, 27, 8, 0));
    expect(msToSastInput(ms ?? 0)).toBe("2026-11-27T10:00");
    expect(sastInputToMs("2026-02-31T10:00")).toBeNull();
    expect(sastInputToMs("2026-11-27T25:00")).toBeNull();
    expect(sastInputToMs("")).toBeNull();
  });
});
