/// <reference types="vite/client" />

/**
 * Which copy of a lot photo each query hands out (P8b2): the small copies for
 * the views that draw it small, the original where it is drawn large, and the
 * original again when a copy is missing.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const SELLER = "user_seller";
const BUYER = "user_buyer";
const ADMIN = "user_admin";
const NOW = Date.UTC(2026, 11, 24, 6, 30);
const HOUR = 3_600_000;
const PAGE = { numItems: 20, cursor: null };

interface Files {
  original: Id<"_storage">;
  thumb: Id<"_storage">;
  small: Id<"_storage">;
  large: Id<"_storage">;
}

interface Urls {
  original: string;
  thumb: string;
  small: string;
  large: string;
}

const makeContext = () => convexTest(schema, modules);

let t: ReturnType<typeof makeContext>;
let fileCount = 0;

/**
 * Stores one file with its own contents, so each has its own URL.
 *
 * @returns The storage id
 */
async function storeFile(): Promise<Id<"_storage">> {
  fileCount++;
  const content = new Blob([`view-photo-${fileCount.toString()}`]);
  return await t.run((ctx) => ctx.storage.store(content));
}

/**
 * The URL of a stored file.
 *
 * @param id - The file
 * @returns Its URL
 */
async function urlOf(id: Id<"_storage">): Promise<string> {
  const url = await t.run((ctx) => ctx.storage.getUrl(id));
  if (!url) throw new Error("file has no URL");
  return url;
}

interface World {
  auctionId: Id<"auctions">;
  /** Live lot whose front photo has copies. */
  sized: Id<"lots">;
  /** Live lot whose front photo has none. */
  plain: Id<"lots">;
  /** Sold lot with copies, won by the buyer. */
  sold: Id<"lots">;
  files: Files;
  plainOriginal: Id<"_storage">;
  urls: Urls;
  plainUrl: string;
}

let w: World;

/**
 * One live sale with a lot that has copies and one that has none, and a sold
 * lot with copies, its payment and its payout.
 *
 * @returns The ids and URLs
 */
async function seed(): Promise<World> {
  const files: Files = {
    original: await storeFile(),
    thumb: await storeFile(),
    small: await storeFile(),
    large: await storeFile(),
  };
  const plainOriginal = await storeFile();
  const urls: Urls = {
    original: await urlOf(files.original),
    thumb: await urlOf(files.thumb),
    small: await urlOf(files.small),
    large: await urlOf(files.large),
  };
  const plainUrl = await urlOf(plainOriginal);
  const ids = await t.run(async (ctx) => {
    for (const [userId, role] of [
      [SELLER, "seller"],
      [BUYER, "buyer"],
      [ADMIN, "admin"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: true,
        createdAt: NOW,
        updatedAt: NOW,
        ...(userId === SELLER && {
          slug: "a-seller",
          publicName: "A Seller",
        }),
      });
    }
    const auctionId = await ctx.db.insert("auctions", {
      title: "Sale",
      status: "published",
      startTime: NOW - HOUR,
      endTime: NOW + 2 * HOUR,
      createdBy: ADMIN,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const base = {
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 100,
      location: "Bethlehem",
      reservePrice: 1000,
      startingPrice: 500,
      currentPrice: 800,
      minIncrement: 10,
      sellerId: SELLER,
    };
    const copies = {
      thumb: files.thumb,
      small: files.small,
      large: files.large,
    };
    const sized = await ctx.db.insert("lots", {
      ...base,
      title: "Sized",
      status: "assigned",
      auctionId,
      lotNumber: 1,
      images: { front: files.original, additional: [] },
      photoSizes: { [files.original]: copies },
    });
    const plain = await ctx.db.insert("lots", {
      ...base,
      title: "Plain",
      status: "assigned",
      auctionId,
      lotNumber: 2,
      images: { front: plainOriginal, additional: [] },
    });
    const sold = await ctx.db.insert("lots", {
      ...base,
      title: "Sold",
      status: "sold",
      winnerId: BUYER,
      settledAt: NOW - HOUR,
      images: { front: files.original, additional: [] },
      photoSizes: { [files.original]: copies },
    });
    for (const lotId of [sized, plain]) {
      await ctx.db.insert("bids", {
        lotId,
        bidderId: BUYER,
        amount: 800,
        timestamp: NOW - 1000,
        status: "valid",
      });
      await ctx.db.insert("watchlist", { userId: BUYER, lotId });
    }
    await ctx.db.insert("engagementScores", {
      auctionId,
      lotId: sized,
      lotNumber: 1,
      watchers: 1,
      bids: 1,
      views: 1,
      score: 10,
      updatedAt: NOW,
    });
    const paymentId = await ctx.db.insert("lotPayments", {
      lotId: sold,
      buyerId: BUYER,
      sellerId: SELLER,
      reference: "AB-1",
      bid: 800,
      premium: 80,
      vat: 12,
      total: 892,
      depositCredit: 0,
      amountDue: 892,
      status: "confirmed",
      payBy: NOW + HOUR,
      createdAt: NOW,
      updatedAt: NOW,
    });
    await ctx.db.insert("sellerPayouts", {
      lotId: sold,
      paymentId,
      sellerId: SELLER,
      salePrice: 800,
      commission: 64,
      vatRatePct: 15,
      vat: 9.6,
      payout: 726.4,
      status: "pending",
      confirmedAt: NOW,
      dueAt: NOW + HOUR,
      createdAt: NOW,
      updatedAt: NOW,
    });
    return { auctionId, sized, plain, sold };
  });
  return { ...ids, files, plainOriginal, urls, plainUrl };
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  t = makeContext();
  w = await seed();
});

afterEach(() => {
  vi.useRealTimers();
});

const as = (subject: string) => t.withIdentity({ subject });

/**
 * The card copies of the sized lot's lead photo.
 *
 * @returns Their URLs
 */
const card = () => ({ small: w.urls.small, large: w.urls.large });

/**
 * A row of a list, found by its lot.
 *
 * @param rows - The rows
 * @param lotId - The lot
 * @returns The row
 */
function rowOf<T extends { _id: Id<"lots"> }>(
  rows: readonly T[],
  lotId: Id<"lots">
): T {
  const row = rows.find((r) => r._id === lotId);
  if (!row) throw new Error("lot missing from result");
  return row;
}

/**
 * Asserts a result names neither the lot's record of copies nor a copy's id.
 *
 * @param result - A query result
 */
function expectNoRecord(result: unknown): void {
  const json = JSON.stringify(result);
  expect(json).not.toContain("photoSizes");
  for (const id of [w.files.thumb, w.files.small, w.files.large]) {
    expect(json).not.toContain(id);
  }
}

describe("card views", () => {
  it("browse hands out the lead photo's card copies beside the original", async () => {
    const result = await t.query(api.auctions.getActiveLots, {
      paginationOpts: PAGE,
      statusFilter: "all",
    });
    const sized = rowOf(result.page, w.sized);
    expect(sized.leadImageUrl).toBe(w.urls.original);
    expect(sized.leadImageCard).toEqual(card());
    const plain = rowOf(result.page, w.plain);
    expect(plain.leadImageUrl).toBe(w.plainUrl);
    expect(plain.leadImageCard).toBeUndefined();
    expectNoRecord(result);
  });

  it("the home grid does the same", async () => {
    const result = await t.query(api.auctions.getHomeLots, {
      auctionIds: [w.auctionId],
    });
    const json = JSON.stringify(result);
    expect(json).toContain(w.urls.small);
    expect(json).toContain(w.urls.large);
    expect(json).toContain(w.urls.original);
    expect(json.match(/leadImageCard/g)).toHaveLength(1);
    expectNoRecord(result);
  });

  it("the sale page grid does the same", async () => {
    const result = await t.query(api.auctions.getEventLots, {
      auctionId: w.auctionId,
    });
    const json = JSON.stringify(result);
    expect(json).toContain(w.urls.large);
    expect(json.match(/leadImageCard/g)).toHaveLength(1);
    expectNoRecord(result);
  });

  it("sale cards list card copies in step with the originals", async () => {
    const result = await t.query(api.auctions.getPublishedAuctions, {
      paginationOpts: PAGE,
    });
    const [sale] = result.page;
    expect(sale.leadImageUrls).toEqual([w.urls.original, w.plainUrl]);
    expect(sale.leadImageCards).toEqual([card(), null]);
    expectNoRecord(result);
  });

  it("the watchlist carries them", async () => {
    const result = await as(BUYER).query(api.watchlist.getWatchedLots, {
      paginationOpts: PAGE,
    });
    expect(rowOf(result.page, w.sized).leadImageCard).toEqual(card());
    expect(rowOf(result.page, w.sized).images.front).toBe(w.urls.original);
    expect(rowOf(result.page, w.plain).leadImageCard).toBeUndefined();
    expectNoRecord(result);
  });

  it("my bids carries them", async () => {
    const result = await as(BUYER).query(api.auctions.getMyBidsOverview, {});
    expect(rowOf(result.bidding, w.sized).leadImageCard).toEqual(card());
    expect(rowOf(result.bidding, w.plain).leadImageCard).toBeUndefined();
    expectNoRecord(result);
  });

  it("the home hero's ranked lot carries them", async () => {
    const result = await t.query(api.engagement.getMostEngagedLotAcrossSales, {
      auctionIds: [w.auctionId],
    });
    expect(result?.lot.leadImageCard).toEqual(card());
    expect(result?.lot.images.front).toBe(w.urls.original);
    expectNoRecord(result);
  });

  it("the seller page has card copies for current lots and a small sold photo", async () => {
    const result = await t.query(api.sellers.getSellerPageLots, {
      slug: "a-seller",
    });
    expect(rowOf(result.current, w.sized).leadImageCard).toEqual(card());
    expect(result.sold.map((lot) => lot.image)).toEqual([w.urls.small]);
    expectNoRecord(result);
  });

  it("won lots carry them beside the original", async () => {
    const result = await as(BUYER).query(api.lotPayments.getMyWonLots, {
      paginationOpts: PAGE,
    });
    expect(result.page[0]?.imageUrl).toBe(w.urls.original);
    expect(result.page[0]?.imageCard).toEqual(card());
    expectNoRecord(result);
  });
});

describe("small fixed views", () => {
  it("my listings and sale details use the small copy", async () => {
    const list = await as(SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      limit: 20,
    });
    const photo = (lotId: Id<"lots">) =>
      list.rows.find((row) => row.lotId === lotId)?.photo;
    expect(photo(w.sized)).toBe(w.urls.small);
    expect(photo(w.plain)).toBe(w.plainUrl);
    const details = await as(SELLER).query(api.sellerSales.getMySaleDetails, {
      lotId: w.sold,
    });
    expect(details?.photo).toBe(w.urls.small);
    expectNoRecord([list, details]);
  });

  it("the payouts queue uses the small copy", async () => {
    const result = await as(ADMIN).query(api.admin.sellerPayouts.listPayouts, {
      status: "pending",
      paginationOpts: PAGE,
    });
    expect(result.page[0]?.photo).toBe(w.urls.small);
    expectNoRecord(result);
  });

  it("the lot headline uses the small copy", async () => {
    const result = await t.query(api.auctions.getLotHeadline, {
      lotId: w.sized,
    });
    expect(result?.photoUrl).toBe(w.urls.small);
  });

  it("the lot page adds thumbnail and display copies beside each original", async () => {
    const sized = await t.query(api.auctions.getLotById, { lotId: w.sized });
    expect(sized?.photos).toEqual([
      {
        url: w.urls.original,
        thumbUrl: w.urls.thumb,
        displayUrl: w.urls.large,
      },
    ]);
    // The lot page reads `photos`; a second list of the same URLs is not sent.
    expect(sized).not.toHaveProperty("images");
    const plain = await t.query(api.auctions.getLotById, { lotId: w.plain });
    expect(plain?.photos).toEqual([{ url: w.plainUrl }]);
    expectNoRecord([sized, plain]);
  });

  it("falls back to the original when a copy's file is gone", async () => {
    await t.run((ctx) => ctx.storage.delete(w.files.small));
    const browse = await t.query(api.auctions.getActiveLots, {
      paginationOpts: PAGE,
      statusFilter: "all",
    });
    expect(rowOf(browse.page, w.sized).leadImageCard).toBeUndefined();
    const sellerPage = await t.query(api.sellers.getSellerPageLots, {
      slug: "a-seller",
    });
    expect(sellerPage.sold[0]?.image).toBe(w.urls.original);
  });
});
