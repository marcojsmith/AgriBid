/// <reference types="vite/client" />

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { convexTest } from "convex-test";

import { api } from "../../_generated/api";
import schema from "../../schema";
import type { Doc, Id } from "../../_generated/dataModel";
import {
  AUCTION_SUMMARY_IMAGE_COUNT,
  AUCTION_SUMMARY_LOT_CAP,
  PUBLISHED_AUCTIONS_MAX_PAGE_SIZE,
} from "../../constants";
import { pickLeadImageRef } from "../../lib/lotSpecs";

/** See bids.paging.test.ts: the glob must cover all of `convex/`. */
const globbedModules = import.meta.glob("../../**/*.*s");
const THIS_DIR = "auctions/queries/";
const modules: Record<string, () => Promise<unknown>> = Object.fromEntries(
  Object.entries(globbedModules).map(([path, load]) => [
    path.startsWith("./") ? `../../${THIS_DIR}${path.slice(2)}` : path,
    load,
  ])
);

const NOW = 1_700_000_000_000;
const HOUR = 60 * 60 * 1000;
const SELLER_ID = "user_seller";
const PAGE = { numItems: 20, cursor: null };

type TestContext = ReturnType<typeof convexTest>;
type LotOverrides = Partial<Doc<"lots">>;

/**
 * Inserts an auction container.
 *
 * @param t - convex-test context
 * @param overrides - Fields overriding the live published defaults
 * @returns The new auction id
 */
async function insertAuction(
  t: TestContext,
  overrides: Partial<Doc<"auctions">> = {}
): Promise<Id<"auctions">> {
  return await t.run(
    async (ctx) =>
      await ctx.db.insert("auctions", {
        title: "Sale",
        status: "published",
        startTime: NOW - HOUR,
        endTime: NOW + HOUR,
        createdBy: "admin",
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
      })
  );
}

/**
 * Inserts a lot assigned to an auction.
 *
 * @param t - convex-test context
 * @param auctionId - Parent auction
 * @param overrides - Fields overriding the defaults
 * @returns The new lot id
 */
async function insertLot(
  t: TestContext,
  auctionId: Id<"auctions">,
  overrides: LotOverrides = {}
): Promise<Id<"lots">> {
  return await t.run(
    async (ctx) =>
      await ctx.db.insert("lots", {
        title: "Lot",
        make: "John Deere",
        model: "8R",
        year: 2020,
        operatingHours: 100,
        location: "Free State",
        reservePrice: 1000,
        startingPrice: 500,
        currentPrice: 500,
        minIncrement: 10,
        sellerId: SELLER_ID,
        status: "assigned",
        auctionId,
        images: { additional: [] },
        ...overrides,
      })
  );
}

/**
 * Reads the first (only) event the public query returns.
 *
 * @param t - convex-test context
 * @returns The first page item
 */
async function firstEvent(t: TestContext) {
  const result = await t.query(api.auctions.getPublishedAuctions, {
    paginationOpts: PAGE,
  });
  return result.page[0];
}

describe("getPublishedAuctions event summary", () => {
  let t: TestContext;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    t = convexTest(schema, modules);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses auction wording for known imported showroom copy in the feed and direct header", async () => {
    const legacy = {
      title: "Showroom stock: fixed-price tractors and implements",
      description:
        "Tractors and implements from We Buy Tractors that were listed at a fixed price. Bidding opens at the listed price.",
    };
    const sale = await insertAuction(t, {
      ...legacy,
      seedId: "wbt:auction:listings",
    });
    const unrelated = await insertAuction(t, legacy);
    const assumed = {
      title: "Showroom stock auction",
      description:
        "Bid on tractors and implements from We Buy Tractors. Each lot shows its opening bid.",
    };
    const { page } = await t.query(api.auctions.getPublishedAuctions, {
      paginationOpts: PAGE,
    });
    expect(page.find((row) => row._id === sale)).toMatchObject(assumed);
    expect(page.find((row) => row._id === unrelated)).toMatchObject(legacy);
    const header = await t.query(api.auctions.getPublishedAuction, {
      auctionId: sale,
    });
    expect(header).toMatchObject(assumed);
    expect(header).not.toHaveProperty("seedId");
    expect(
      await t.query(api.share.getSaleShare, { auctionId: sale })
    ).toMatchObject({ title: assumed.title });
    expect(await t.run((ctx) => ctx.db.get("auctions", sale))).toMatchObject(
      legacy
    );
  });

  it("leaves edited showroom copy intact", async () => {
    const edited = {
      title: "Our Spring Tractor Sale",
      description: "Come see the machinery in Paarl.",
    };
    const sale = await insertAuction(t, {
      ...edited,
      seedId: "wbt:auction:listings",
    });
    expect(await firstEvent(t)).toMatchObject(edited);
    expect(
      await t.query(api.auctions.getPublishedAuction, { auctionId: sale })
    ).toMatchObject(edited);
  });

  it("reports a known empty direct sale even when it has an unpublished lot and no count row", async () => {
    const sale = await insertAuction(t);
    await insertLot(t, sale, { status: "approved" });
    expect(
      await t.query(api.auctions.getPublishedAuction, { auctionId: sale })
    ).toMatchObject({ empty: true });
    await insertLot(t, sale);
    expect(
      await t.query(api.auctions.getPublishedAuction, { auctionId: sale })
    ).toMatchObject({ empty: false });
  });

  it("retains a sale when the zero visible lots came from a capped read", async () => {
    const sale = await insertAuction(t);
    for (let i = 0; i <= AUCTION_SUMMARY_LOT_CAP; i++) {
      await insertLot(t, sale, { hiddenByFlags: true });
    }
    expect(await firstEvent(t)).toMatchObject({
      lotCount: 0,
      lotCountCapped: true,
    });
    expect(
      await t.query(api.auctions.getPublishedAuction, { auctionId: sale })
    ).toMatchObject({ empty: false });
  });

  it("returns the scheduled end as effectiveEndTime without extensions", async () => {
    await insertAuction(t);
    expect((await firstEvent(t)).effectiveEndTime).toBe(NOW + HOUR);
  });

  it("picks up a lot's extendedEndTime in effectiveEndTime", async () => {
    const auctionId = await insertAuction(t, {
      startTime: NOW - 2 * HOUR,
      endTime: NOW - 1000,
    });
    await insertLot(t, auctionId, { extendedEndTime: NOW + 60_000 });
    await insertLot(t, auctionId, { extendedEndTime: NOW + 30_000 });
    expect((await firstEvent(t)).effectiveEndTime).toBe(NOW + 60_000);
  });

  it("excludes draft, pending and rejected lots from price and photos", async () => {
    const auctionId = await insertAuction(t);
    for (const status of ["draft", "pending_review", "rejected"] as const) {
      await insertLot(t, auctionId, {
        status,
        currentPrice: 1,
        images: { front: "https://cdn/private.jpg" },
      });
    }
    await insertLot(t, auctionId, { currentPrice: 600 });
    const event = await firstEvent(t);
    expect(event.fromPrice).toBe(600);
    expect(event.leadImageUrls).toEqual([]);
  });

  it("excludes draft auctions from the feed", async () => {
    await insertAuction(t, { status: "draft" });
    const result = await t.query(api.auctions.getPublishedAuctions, {
      paginationOpts: PAGE,
    });
    expect(result.page).toEqual([]);
  });

  it("returns an empty summary for an auction with no lots", async () => {
    await insertAuction(t);
    expect(await firstEvent(t)).toMatchObject({
      lotCount: 0,
      lotCountCapped: false,
      fromPrice: null,
      leadImageUrls: [],
      location: null,
    });
  });

  it("counts only buyer-visible lots", async () => {
    const auctionId = await insertAuction(t);
    await insertLot(t, auctionId);
    await insertLot(t, auctionId, { status: "sold" });
    await insertLot(t, auctionId, { status: "unsold" });
    await insertLot(t, auctionId, { hiddenByFlags: true });
    await insertLot(t, auctionId, { hiddenByFlags: false });
    for (const status of [
      "draft",
      "pending_review",
      "approved",
      "rejected",
    ] as const) {
      await insertLot(t, auctionId, { status });
    }
    const event = await firstEvent(t);
    expect(event.lotCount).toBe(4);
    expect(event.lotCountCapped).toBe(false);
  });

  it("uses the lowest current price, with and without bids", async () => {
    const auctionId = await insertAuction(t);
    await insertLot(t, auctionId, { startingPrice: 800, currentPrice: 800 });
    const cheapId = await insertLot(t, auctionId, {
      startingPrice: 300,
      currentPrice: 300,
    });
    expect((await firstEvent(t)).fromPrice).toBe(300);

    // A bid raises the cheapest lot; the next-lowest now sets the floor.
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", cheapId, { currentPrice: 900 });
    });
    expect((await firstEvent(t)).fromPrice).toBe(800);
  });

  it("ignores hidden lots for the price and the location", async () => {
    const auctionId = await insertAuction(t);
    await insertLot(t, auctionId, {
      hiddenByFlags: true,
      currentPrice: 1,
      location: "Hidden",
    });
    await insertLot(t, auctionId, { currentPrice: 700, location: "Limpopo" });
    expect(await firstEvent(t)).toMatchObject({
      fromPrice: 700,
      location: "Limpopo",
    });
  });

  it("prices only still-open lots on a live sale", async () => {
    const auctionId = await insertAuction(t);
    await insertLot(t, auctionId, { status: "sold", currentPrice: 50 });
    await insertLot(t, auctionId, { currentPrice: 400 });
    expect((await firstEvent(t)).fromPrice).toBe(400);
  });

  it("prices settled lots on a closed sale", async () => {
    const auctionId = await insertAuction(t, { status: "closed" });
    await insertLot(t, auctionId, { status: "sold", currentPrice: 50 });
    await insertLot(t, auctionId, { status: "unsold", currentPrice: 90 });
    expect((await firstEvent(t)).fromPrice).toBe(50);
  });

  it("skips a lot whose photo cannot be resolved in favour of the next", async () => {
    const auctionId = await insertAuction(t);
    const deleted = await t.run(async (ctx) => {
      const id = await ctx.storage.store(new Blob(["x"]));
      await ctx.storage.delete(id);
      return id;
    });
    await insertLot(t, auctionId, { images: { front: deleted } });
    await insertLot(t, auctionId, { images: { front: "https://cdn/ok.jpg" } });
    expect((await firstEvent(t)).leadImageUrls).toEqual(["https://cdn/ok.jpg"]);
  });

  it("resolves storage ids to URLs", async () => {
    const auctionId = await insertAuction(t);
    const stored = await t.run(
      async (ctx) => await ctx.storage.store(new Blob(["img"]))
    );
    await insertLot(t, auctionId, { images: { front: stored } });
    const [url] = (await firstEvent(t)).leadImageUrls;
    expect(url).toBeDefined();
    expect(url).toMatch(/^https?:\/\//);
  });

  it("clamps oversized pages", async () => {
    for (let i = 0; i < PUBLISHED_AUCTIONS_MAX_PAGE_SIZE + 2; i++) {
      await insertAuction(t, { title: `s${String(i)}` });
    }
    const result = await t.query(api.auctions.getPublishedAuctions, {
      paginationOpts: { numItems: 100, cursor: null },
    });
    expect(result.page).toHaveLength(PUBLISHED_AUCTIONS_MAX_PAGE_SIZE);
    expect(result.isDone).toBe(false);
    expect(result.continueCursor).toBe(
      String(PUBLISHED_AUCTIONS_MAX_PAGE_SIZE)
    );
  });

  it("takes the location of the first lot in the sale", async () => {
    const auctionId = await insertAuction(t);
    await insertLot(t, auctionId, { location: "Western Cape" });
    await insertLot(t, auctionId, { location: "Gauteng" });
    expect((await firstEvent(t)).location).toBe("Western Cape");
  });

  it("returns one lead photo per lot, capped at three, in sale order", async () => {
    const auctionId = await insertAuction(t);
    for (const n of [1, 2, 3, 4]) {
      await insertLot(t, auctionId, {
        images: { front: `https://cdn/${String(n)}.jpg`, additional: [] },
      });
    }
    const event = await firstEvent(t);
    expect(event.leadImageUrls).toHaveLength(AUCTION_SUMMARY_IMAGE_COUNT);
    expect(event.leadImageUrls).toEqual([
      "https://cdn/1.jpg",
      "https://cdn/2.jpg",
      "https://cdn/3.jpg",
    ]);
  });

  it("skips lots without an image and handles legacy array images", async () => {
    const auctionId = await insertAuction(t);
    await insertLot(t, auctionId, { images: { additional: [] } });
    await insertLot(t, auctionId, { images: ["https://cdn/legacy.jpg"] });
    await insertLot(t, auctionId, { images: [] });
    await insertLot(t, auctionId, {
      images: { cabin: "https://cdn/cabin.jpg", additional: [] },
    });
    expect((await firstEvent(t)).leadImageUrls).toEqual([
      "https://cdn/legacy.jpg",
      "https://cdn/cabin.jpg",
    ]);
  });

  it("flags and bounds the lot count when a status hits the cap", async () => {
    const auctionId = await insertAuction(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < AUCTION_SUMMARY_LOT_CAP + 5; i++) {
        await ctx.db.insert("lots", {
          title: `Lot ${String(i)}`,
          make: "Fendt",
          model: "700",
          year: 2021,
          operatingHours: 10,
          location: "KZN",
          reservePrice: 1,
          startingPrice: 1,
          currentPrice: 1,
          minIncrement: 1,
          sellerId: SELLER_ID,
          status: "assigned",
          auctionId,
          images: { additional: [] },
        });
      }
    });
    const event = await firstEvent(t);
    expect(event.lotCount).toBe(AUCTION_SUMMARY_LOT_CAP);
    expect(event.lotCountCapped).toBe(true);
  });

  it("makes progress when numItems is 0", async () => {
    await insertAuction(t, { title: "a" });
    await insertAuction(t, { title: "b" });
    const first = await t.query(api.auctions.getPublishedAuctions, {
      paginationOpts: { numItems: 0, cursor: null },
    });
    expect(first.page).toHaveLength(1);
    expect(first.isDone).toBe(false);
    const second = await t.query(api.auctions.getPublishedAuctions, {
      paginationOpts: { numItems: 0, cursor: first.continueCursor },
    });
    expect(second.page).toHaveLength(1);
    expect(second.isDone).toBe(true);
  });

  it("finishes with an empty cursor when the clamped page ends the list exactly", async () => {
    for (let i = 0; i < PUBLISHED_AUCTIONS_MAX_PAGE_SIZE; i++) {
      await insertAuction(t, { title: `s${String(i)}` });
    }
    const result = await t.query(api.auctions.getPublishedAuctions, {
      paginationOpts: { numItems: 50, cursor: null },
    });
    expect(result.page).toHaveLength(PUBLISHED_AUCTIONS_MAX_PAGE_SIZE);
    expect(result.isDone).toBe(true);
    expect(result.continueCursor).toBe("");
  });

  it("still paginates with the manual cursor", async () => {
    for (const title of ["a", "b", "c"]) {
      await insertAuction(t, { title });
    }
    const first = await t.query(api.auctions.getPublishedAuctions, {
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page).toHaveLength(2);
    expect(first.isDone).toBe(false);
    const second = await t.query(api.auctions.getPublishedAuctions, {
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    });
    expect(second.page).toHaveLength(1);
    expect(second.isDone).toBe(true);
  });
});

describe("pickLeadImageRef", () => {
  it("prefers front, cabin, engine, rear, then additional[0]", () => {
    expect(pickLeadImageRef({ front: "f", cabin: "c" })).toBe("f");
    expect(pickLeadImageRef({ cabin: "c", engine: "e" })).toBe("c");
    expect(pickLeadImageRef({ engine: "e", rear: "r" })).toBe("e");
    expect(pickLeadImageRef({ rear: "r", additional: ["a"] })).toBe("r");
    expect(pickLeadImageRef({ additional: ["a", "b"] })).toBe("a");
  });

  it("ignores blank entries and returns undefined with no image", () => {
    expect(pickLeadImageRef({ front: "  ", engine: "e" })).toBe("e");
    expect(pickLeadImageRef({})).toBeUndefined();
    expect(pickLeadImageRef([])).toBeUndefined();
    expect(pickLeadImageRef(["", "x"])).toBe("x");
  });
});

describe("getPublishedAuctions open lot count", () => {
  let t: TestContext;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    t = convexTest(schema, modules);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const mixedSale = async () => {
    const auctionId = await insertAuction(t);
    await insertLot(t, auctionId);
    await insertLot(t, auctionId);
    await insertLot(t, auctionId, { hiddenByFlags: true });
    await insertLot(t, auctionId, { status: "sold" });
    await insertLot(t, auctionId, { status: "unsold" });
    await insertLot(t, auctionId, { status: "under_consideration" });
    return auctionId;
  };

  it("counts only lots still open, without hidden ones", async () => {
    await mixedSale();
    expect(await firstEvent(t)).toMatchObject({
      lotCount: 5,
      openLotCount: 2,
      openLotCountCapped: false,
    });
  });

  it("is exact for a large sale: the counter minus the settled lots", async () => {
    const auctionId = await mixedSale();
    await t.run((ctx) =>
      ctx.db.insert("counters", {
        name: `lots:${auctionId}`,
        total: 100,
        updatedAt: NOW,
      })
    );
    for (let i = 0; i < AUCTION_SUMMARY_LOT_CAP; i++) {
      await insertLot(t, auctionId);
    }
    expect(await firstEvent(t)).toMatchObject({
      openLotCount: 97,
      openLotCountCapped: false,
    });
  });

  it("is a lower bound when neither way can be exact", async () => {
    const auctionId = await insertAuction(t);
    for (let i = 0; i <= AUCTION_SUMMARY_LOT_CAP; i++) {
      await insertLot(t, auctionId);
    }
    expect(await firstEvent(t)).toMatchObject({
      openLotCount: AUCTION_SUMMARY_LOT_CAP,
      openLotCountCapped: true,
    });
  });
});
