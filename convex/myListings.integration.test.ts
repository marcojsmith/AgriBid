/// <reference types="vite/client" />

/**
 * My listings queries against an in-memory Convex backend: grouping and order
 * per filter, counts, search, limits, and that a seller only ever sees their
 * own lots and never the buyer or the collection address.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const SELLER = "user_seller";
const OTHER = "user_other";
const BUYER = "user_buyer";
const HOUR = 3_600_000;

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;
const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

/**
 * Seeds the seller and another seller, and a live sale.
 *
 * @param t - Test context
 * @returns The sale id
 */
async function seed(t: Ctx): Promise<Id<"auctions">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    for (const userId of [SELLER, OTHER, BUYER]) {
      await ctx.db.insert("profiles", {
        userId,
        role: "seller",
        isVerified: true,
        createdAt: now,
        updatedAt: now,
      });
    }
    return await ctx.db.insert("auctions", {
      title: "Year End Auction",
      status: "published",
      startTime: now - HOUR,
      endTime: now + 2 * HOUR,
      createdBy: SELLER,
      createdAt: now,
      updatedAt: now,
    });
  });
}

/**
 * Inserts a lot for the seller.
 *
 * @param t - Test context
 * @param overrides - Field overrides
 * @returns The lot id
 */
async function lot(
  t: Ctx,
  overrides: Partial<Doc<"lots">> = {}
): Promise<Id<"lots">> {
  return await t.run(
    async (ctx) =>
      await ctx.db.insert("lots", {
        title: "Case JX 110",
        make: "Case",
        model: "JX 110",
        year: 2015,
        operatingHours: 4000,
        location: "Heidelberg",
        reservePrice: 145_000,
        startingPrice: 100_000,
        currentPrice: 100_000,
        minIncrement: 1000,
        sellerId: SELLER,
        status: "draft",
        images: { additional: [] },
        createdAt: Date.now(),
        ...overrides,
      })
  );
}

/**
 * Sets a lot's bid and watcher counters.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @param bids - Valid bids
 * @param watchers - Watchers
 */
async function counters(
  t: Ctx,
  lotId: Id<"lots">,
  bids: number,
  watchers: number
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("counters", {
      name: `bids:${lotId}`,
      total: bids,
      updatedAt: 1,
    });
    await ctx.db.insert("counters", {
      name: `watchers:${lotId}`,
      total: watchers,
      updatedAt: 1,
    });
  });
}

describe("myListings", () => {
  it("returns nothing for a signed-out caller", async () => {
    const t = makeContext();
    await seed(t);
    await lot(t);
    const list = await t.query(api.myListings.listMyLots, {
      filter: "all",
      limit: 20,
    });
    expect(list.rows).toEqual([]);
    expect(list.hasMore).toBe(false);
    expect(list.minPhotos).toBe(8);
    expect(await t.query(api.myListings.getMyListingCounts, {})).toEqual({
      all: 0,
      todo: 0,
      progress: 0,
      closed: 0,
      capped: false,
    });
  });

  it("groups To do: decisions by deadline, then not approved, then drafts by last save", async () => {
    const t = makeContext();
    const auctionId = await seed(t);
    const now = Date.now();
    const draftOld = await lot(t, {
      title: "Old draft",
      updatedAt: now - HOUR,
    });
    const draftNew = await lot(t, {
      title: "New draft",
      updatedAt: now,
      images: {
        front: "https://img.test/a.jpg",
        engine: "https://img.test/b.jpg",
      },
    });
    const rejected = await lot(t, {
      title: "Landini",
      status: "rejected",
      rejectedAt: now,
      rejectionReason: "Replace the blurred hour-meter photo.",
    });
    const laterDecision = await lot(t, {
      title: "Later",
      status: "under_consideration",
      auctionId,
      considerationDeadline: now + 40 * HOUR,
      currentPrice: 138_000,
    });
    const soonDecision = await lot(t, {
      title: "Soon",
      status: "under_consideration",
      auctionId,
      considerationDeadline: now + 2 * HOUR,
      currentPrice: 120_000,
    });
    await counters(t, soonDecision, 3, 0);
    await lot(t, { title: "Not mine", sellerId: OTHER, status: "rejected" });

    const list = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "todo",
      limit: 20,
    });
    expect(list.rows.map((r) => r.lotId)).toEqual([
      soonDecision,
      laterDecision,
      rejected,
      draftNew,
      draftOld,
    ]);
    const decision = list.rows[0];
    expect(decision.auctionTitle).toBe("Year End Auction");
    expect(decision.reserveState).toBe("not_met");
    expect(decision.bidCount).toBe(3);
    const rejectedRow = list.rows[2];
    expect(rejectedRow.rejectionReason).toBe(
      "Replace the blurred hour-meter photo."
    );
    expect(rejectedRow.canResubmit).toBe(true);
    expect(list.rows[3].photoCount).toBe(2);
    expect(list.rows[3].photo).toBe("https://img.test/a.jpg");
    expect(list.rows[3].savedAt).toBe(now);
    // Rows carry no buyer, seller or address.
    for (const row of list.rows) {
      expect(row).not.toHaveProperty("sellerId");
      expect(row).not.toHaveProperty("winnerId");
      expect(row).not.toHaveProperty("collectionAddress");
    }
  });

  it("shows lots in a sale with the sale window, bids and watchers", async () => {
    const t = makeContext();
    const auctionId = await seed(t);
    await t.run((ctx) =>
      ctx.db.patch("auctions", auctionId, {
        title: "Showroom stock: fixed-price tractors and implements",
        seedId: "wbt:auction:listings",
      })
    );
    const live = await lot(t, {
      title: "John Deere 8335R",
      status: "assigned",
      auctionId,
      lotNumber: 2,
      currentPrice: 612_000,
      reservePrice: 600_000,
      extendedEndTime: Date.now() + 3 * HOUR,
    });
    await counters(t, live, 7, 11);
    const pending = await lot(t, { status: "pending_review" });
    const approved = await lot(t, { status: "approved" });

    const list = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "progress",
      limit: 20,
    });
    expect(list.rows.map((r) => r.lotId)).toEqual([live, pending, approved]);
    const row = list.rows[0];
    expect(row).toMatchObject({
      lotNumber: 2,
      auctionTitle: "Showroom stock auction",
      auctionStatus: "published",
      reserveState: "met",
      bidCount: 7,
      watcherCount: 11,
    });
    expect(row.closesAt).toBeGreaterThan(Date.now() + 2 * HOUR);
  });

  it("shows the buyer payment on sold lots and none for older sales", async () => {
    const t = makeContext();
    const auctionId = await seed(t);
    const paid = await lot(t, { status: "sold", auctionId, winnerId: BUYER });
    const legacy = await lot(t, { status: "sold", winnerId: BUYER });
    const unsold = await lot(t, { status: "unsold" });
    await t.run(async (ctx) => {
      await ctx.db.insert("lotPayments", {
        lotId: paid,
        buyerId: BUYER,
        sellerId: SELLER,
        reference: "AB-1",
        bid: 52_000,
        premium: 6240,
        vat: 936,
        total: 59_176,
        depositCredit: 0,
        amountDue: 59_176,
        status: "confirmed",
        payBy: 1,
        confirmedAt: 1,
        collectionAt: 5,
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const list = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "closed",
      limit: 20,
    });
    const byId = new Map(list.rows.map((r) => [r.lotId, r]));
    expect(byId.get(paid)?.payment).toEqual({
      status: "confirmed",
      collectionAt: 5,
    });
    expect(byId.get(legacy)?.payment).toEqual({ status: "none" });
    expect(byId.get(unsold)?.payment).toBeUndefined();
    expect(list.rows[list.rows.length - 1]?.lotId).toBe(unsold);
  });

  it("counts every filter from bounded per-status counts", async () => {
    const t = makeContext();
    await seed(t);
    await lot(t, { status: "draft" });
    await lot(t, { status: "rejected" });
    await lot(t, { status: "pending_review" });
    await lot(t, { status: "assigned" });
    await lot(t, { status: "sold" });
    await lot(t, { status: "unsold" });
    await lot(t, { status: "unsold" });
    await lot(t, { status: "draft", sellerId: OTHER });
    expect(
      await as(t, SELLER).query(api.myListings.getMyListingCounts, {})
    ).toEqual({ all: 7, todo: 2, progress: 2, closed: 3, capped: false });
  });

  it("stops at the limit and says there are more", async () => {
    const t = makeContext();
    await seed(t);
    for (let i = 0; i < 5; i++) {
      await lot(t, { status: "pending_review", title: `Lot ${String(i)}` });
    }
    const list = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      limit: 3,
    });
    expect(list.rows).toHaveLength(3);
    expect(list.hasMore).toBe(true);
    const rest = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      limit: 1000,
    });
    expect(rest.rows).toHaveLength(5);
    expect(rest.hasMore).toBe(false);
  });

  it("sorts newest or oldest first within a filter and across all", async () => {
    const t = makeContext();
    await seed(t);
    const a = await lot(t, { status: "sold" });
    const b = await lot(t, { status: "unsold" });
    const c = await lot(t, { status: "sold" });
    const newest = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "closed",
      sort: "newest",
      limit: 20,
    });
    expect(newest.rows.map((r) => r.lotId)).toEqual([c, b, a]);
    const oldest = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      sort: "oldest",
      limit: 2,
    });
    expect(oldest.rows.map((r) => r.lotId)).toEqual([a, b]);
    expect(oldest.hasMore).toBe(true);
  });

  it("searches titles and lot numbers within the filter", async () => {
    const t = makeContext();
    const auctionId = await seed(t);
    const deere = await lot(t, {
      title: "John Deere 8335R",
      status: "assigned",
      auctionId,
      lotNumber: 12,
    });
    const lotTwelveOld = await lot(t, {
      title: "Bell 315",
      status: "sold",
      lotNumber: 12,
    });
    await lot(t, { title: "John Deere 1140", status: "draft" });
    await lot(t, { title: "John Deere other seller", sellerId: OTHER });

    const byTitle = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "progress",
      search: "deere",
      limit: 20,
    });
    expect(byTitle.rows.map((r) => r.lotId)).toEqual([deere]);

    const byNumber = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      search: "12",
      limit: 20,
    });
    expect(byNumber.rows.map((r) => r.lotId)).toEqual([deere, lotTwelveOld]);

    const newestFirst = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      search: "12",
      sort: "newest",
      limit: 20,
    });
    expect(newestFirst.rows.map((r) => r.lotId)).toEqual([lotTwelveOld, deere]);
    const oldestFirst = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      search: "12",
      sort: "oldest",
      limit: 1,
    });
    expect(oldestFirst.rows.map((r) => r.lotId)).toEqual([deere]);
    expect(oldestFirst.hasMore).toBe(true);
  });

  it("applies the filter before the search cap, so a busy dealer still finds To do lots", async () => {
    const t = makeContext();
    await seed(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i += 1) {
        await ctx.db.insert("lots", {
          title: `John Deere ${String(i)}`,
          make: "John Deere",
          model: String(i),
          year: 2010,
          operatingHours: 1000,
          location: "Bethal",
          reservePrice: 0,
          startingPrice: 1000,
          currentPrice: 1000,
          minIncrement: 100,
          sellerId: SELLER,
          status: "sold",
          lotNumber: 7,
          images: { front: "https://img.test/x.jpg" },
          createdAt: i,
        });
      }
    });
    const draft = await lot(t, {
      title: "John Deere draft",
      status: "draft",
      lotNumber: 7,
    });
    const byTitle = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "todo",
      search: "John Deere",
      limit: 20,
    });
    expect(byTitle.rows.map((r) => r.lotId)).toEqual([draft]);
    const byNumber = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "todo",
      search: "7",
      limit: 20,
    });
    expect(byNumber.rows.map((r) => r.lotId)).toEqual([draft]);
  });

  it("says when the list has reached the most it will show", async () => {
    const t = makeContext();
    await seed(t);
    await lot(t, { status: "approved" });
    await lot(t, { status: "approved" });
    const under = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      limit: 1,
    });
    expect(under).toMatchObject({ hasMore: true, limitReached: false });
    const short = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      limit: 500,
    });
    expect(short).toMatchObject({ hasMore: false, limitReached: false });
    await t.run(async (ctx) => {
      for (let i = 0; i < 200; i += 1) {
        await ctx.db.insert("lots", {
          title: `Lot ${String(i)}`,
          make: "Case",
          model: "JX",
          year: 2015,
          operatingHours: 100,
          location: "Bethal",
          reservePrice: 0,
          startingPrice: 1000,
          currentPrice: 1000,
          minIncrement: 100,
          sellerId: SELLER,
          status: "approved",
          images: { front: "https://img.test/x.jpg" },
          createdAt: i,
        });
      }
    });
    const capped = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      limit: 500,
    });
    expect(capped.rows).toHaveLength(200);
    expect(capped).toMatchObject({ hasMore: true, limitReached: true });
  });

  it("returns one lot only to its seller", async () => {
    const t = makeContext();
    await seed(t);
    const mine = await lot(t, { status: "approved" });
    const theirs = await lot(t, { sellerId: OTHER });
    const row = await as(t, SELLER).query(api.myListings.getMyLot, {
      lotId: mine,
    });
    expect(row?.status).toBe("approved");
    expect(
      await as(t, SELLER).query(api.myListings.getMyLot, { lotId: theirs })
    ).toBeNull();
    expect(await t.query(api.myListings.getMyLot, { lotId: mine })).toBeNull();
  });
});
