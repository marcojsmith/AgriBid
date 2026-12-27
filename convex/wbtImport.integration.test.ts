/// <reference types="vite/client" />

/**
 * Integration coverage (real in-memory Convex backend) for the
 * webuytractors.shop demo import, the weekly re-time and the multi-sale
 * featured lot.
 */

import { describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";
import { MS_PER_DAY } from "./constants";
import {
  FEATURED_DEMO_BID_COUNT,
  buildLotInput,
  type RawLot,
} from "./lib/wbtImport";
import { bidCounterName, watcherCounterName } from "./lib/lotCounters";
import { getCounter, updateCounter } from "./admin_utils";
import { insertBid } from "./lib/bidderNumbers";

const modules = import.meta.glob("./**/*.*s");

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

/**
 * Builds a raw lot for `buildLotInput`.
 * @param overrides - Fields to override
 * @returns A raw lot
 */
function raw(overrides: Partial<RawLot> = {}): RawLot {
  return {
    lotNumber: 1,
    title: "Massey Ferguson 290",
    make: "Massey Ferguson",
    model: "290",
    year: null,
    hours: null,
    category: null,
    town: "Pretoria",
    province: null,
    price: 100000,
    openingBid: 100000,
    description: null,
    photos: ["https://x.test/a.jpg"],
    sourceUrl: "https://auctions.webuytractors.shop/ui/auctions/1",
    bidwranglerItemId: 1,
    reserveSet: true,
    ...overrides,
  };
}

/**
 * Stores a tiny file so lots can hold real storage ids.
 * @param t - Test context
 * @returns The storage id
 */
async function storePhoto(t: TestContext): Promise<string> {
  return await t.run(async (ctx) => ctx.storage.store(new Blob(["x"])));
}

/**
 * Creates the seller and one sale of the given role.
 * @param t - Test context
 * @param role - Timeline role
 * @param seedId - Sale key
 * @param closedOrder - Closed order
 * @returns The auction id
 */
async function makeSale(
  t: TestContext,
  role: "live" | "upcoming" | "closed",
  seedId: string,
  closedOrder = 0
): Promise<Id<"auctions">> {
  await t.mutation(internal.wbtImport.ensureSeller, {});
  return await t.mutation(internal.wbtImport.upsertSale, {
    seedId,
    role,
    closedOrder,
    title: `Sale ${seedId}`,
    description: "d",
  });
}

describe("wbtImport", () => {
  it("creates the seller once, as a VAT-registered dealer with no contact details", async () => {
    const t = createTestContext();
    await t.mutation(internal.wbtImport.ensureSeller, {});
    await t.mutation(internal.wbtImport.ensureSeller, {});
    const sellers = await t.run((ctx) =>
      ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", "wbt-seller"))
        .collect()
    );
    expect(sellers).toHaveLength(1);
    expect(sellers[0]).toMatchObject({
      name: "We Buy Tractors",
      sellerType: "dealer",
      vatRegistered: true,
    });
    expect(sellers[0].email).toBeUndefined();
    expect(sellers[0].phoneNumber).toBeUndefined();
  });

  it("fills missing fields on an existing seller without overwriting VAT status", async () => {
    const t = createTestContext();
    await t.run((ctx) =>
      ctx.db.insert("profiles", {
        userId: "wbt-seller",
        role: "seller",
        isVerified: true,
        vatRegistered: false,
        createdAt: 1,
        updatedAt: 1,
      })
    );
    await t.mutation(internal.wbtImport.ensureSeller, {});
    const seller = await t.run((ctx) =>
      ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", "wbt-seller"))
        .unique()
    );
    expect(seller).toMatchObject({
      vatRegistered: false,
      sellerType: "dealer",
    });
  });

  it("turns an existing farming-business seller into a dealer", async () => {
    const t = createTestContext();
    await t.run((ctx) =>
      ctx.db.insert("profiles", {
        userId: "wbt-seller",
        role: "seller",
        isVerified: true,
        sellerType: "farming_business",
        vatRegistered: true,
        companyName: "We Buy Tractors",
        createdAt: 1,
        updatedAt: 1,
      })
    );
    await t.mutation(internal.wbtImport.ensureSeller, {});
    const seller = await t.run((ctx) =>
      ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", "wbt-seller"))
        .unique()
    );
    expect(seller).toMatchObject({
      sellerType: "dealer",
      vatRegistered: true,
      companyName: "We Buy Tractors",
    });
    expect(seller?.updatedAt).toBeGreaterThan(1);
  });

  it("upserts a sale on its key and places it on the timeline", async () => {
    const t = createTestContext();
    const live = await makeSale(t, "live", "wbt:auction:1");
    const again = await makeSale(t, "live", "wbt:auction:1");
    expect(again).toBe(live);
    const sale = await t.run((ctx) => ctx.db.get("auctions", live));
    expect(sale?.status).toBe("published");
    expect(sale?.endTime).toBeGreaterThan(Date.now());
    expect(sale?.defaultBuyerPremiumPct).toBe(0.12);
    const closed = await makeSale(t, "closed", "wbt:auction:2", 1);
    expect((await t.run((ctx) => ctx.db.get("auctions", closed)))?.status).toBe(
      "closed"
    );
    await expect(
      t.mutation(internal.wbtImport.upsertSale, {
        seedId: "other:1",
        role: "live",
        closedOrder: 0,
        title: "x",
        description: "x",
      })
    ).rejects.toThrow(/prefix/);
  });

  it("can reattach an imported lot without changing its assignment timestamp", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "live", "wbt:auction:1");
    const input = buildLotInput(
      raw(),
      { role: "live", seedId: "wbt:auction:1" },
      0,
      1,
      1,
      []
    );
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: [input],
    });
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing imported lot");
    await t.run((ctx) =>
      ctx.db.patch("lots", lot._id, {
        saleAssignedAt: 123,
        auctionId: undefined,
        status: "approved",
        currentPrice: 999,
      })
    );
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: [input],
    });
    const state = await t.query(
      internal.auctions.queries.lotPage.getCompactLiveState,
      { lotId: lot._id, auctionId: sale }
    );
    expect(state).toMatchObject({
      auctionId: sale,
      saleAssignedAt: 123,
      currentPrice: input.currentPrice,
    });
  });

  it("imports lots idempotently with the auction premium snapshot", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "live", "wbt:auction:1");
    const photo = await storePhoto(t);
    const lots = [
      buildLotInput(raw(), { role: "live", seedId: "wbt:auction:1" }, 0, 2, 4, [
        photo,
      ]),
      buildLotInput(
        raw({ bidwranglerItemId: 2, lotNumber: 9, title: "Ford 5000" }),
        { role: "live", seedId: "wbt:auction:1" },
        1,
        2,
        9,
        [photo]
      ),
    ];
    const first = await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots,
    });
    expect(first).toEqual({ created: 2, updated: 0 });
    const second = await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: lots.map((lot) => ({ ...lot, photos: [] })),
    });
    expect(second).toEqual({ created: 0, updated: 2 });

    const stored = await t.run((ctx) => ctx.db.query("lots").collect());
    expect(stored).toHaveLength(2);
    for (const lot of stored) {
      expect(lot).toMatchObject({
        sellerId: "wbt-seller",
        resolvedBuyerPremiumPct: 0.12,
        premiumSource: "auction",
        commissionSource: "auction",
        sellerVatRegistered: true,
        sellerType: "dealer",
        status: "assigned",
        year: 0,
      });
      // Empty photos on a re-run keep what is stored.
      expect(lot.images).toMatchObject({ front: photo });
    }
    const counter = await t.run((ctx) =>
      ctx.db
        .query("counters")
        .filter((q) => q.eq(q.field("name"), `lotNumber:${sale}`))
        .unique()
    );
    expect(counter?.total).toBe(9);

    const listed = await t.query(internal.wbtImport.listImportedLots, {});
    expect(listed).toEqual(
      expect.arrayContaining([{ seedId: "wbt:lot:1", photoCount: 1 }])
    );
  });

  it("re-import keeps the price, status and bids of a lot a real person bid on", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "live", "wbt:auction:1");
    const photo = await storePhoto(t);
    const lots = [
      buildLotInput(raw(), { role: "live", seedId: "wbt:auction:1" }, 0, 1, 1, [
        photo,
      ]),
    ];
    await t.mutation(internal.wbtImport.upsertLots, { auctionId: sale, lots });
    const [lot] = await t.run((ctx) => ctx.db.query("lots").collect());
    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId: lot._id,
        bidderId: "user_real",
        amount: 77000,
        timestamp: Date.now(),
        status: "valid",
      });
      await ctx.db.insert("bids", {
        lotId: lot._id,
        bidderId: "mock-buyer-1",
        amount: 1000,
        timestamp: Date.now(),
        status: "valid",
      });
      await ctx.db.patch("lots", lot._id, { currentPrice: 77000 });
    });
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: lots.map((l) => ({ ...l, title: "Renamed", photos: [] })),
    });
    const after = await t.run((ctx) => ctx.db.get("lots", lot._id));
    expect(after).toMatchObject({ title: "Renamed", currentPrice: 77000 });
    const bids = await t.run((ctx) => ctx.db.query("bids").collect());
    expect(bids).toHaveLength(2);
  });

  it.each([
    "real beyond the read limit",
    "voided demo",
    "voided real",
    "too many demo bids",
  ])("preserves bidding history for %s", async (scenario) => {
    const t = createTestContext();
    const sale = await makeSale(t, "live", "wbt:auction:1");
    const input = buildLotInput(
      raw(),
      { role: "live", seedId: "wbt:auction:1" },
      0,
      1,
      1,
      []
    );
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: [input],
    });
    const [lot] = await t.run((ctx) => ctx.db.query("lots").collect());
    await t.run(async (ctx) => {
      const count =
        scenario === "real beyond the read limit"
          ? 501
          : scenario === "too many demo bids"
            ? 21
            : 1;
      for (let i = 0; i < count; i++) {
        await ctx.db.insert("bids", {
          lotId: lot._id,
          bidderId:
            scenario === "voided real" ||
            (scenario === "real beyond the read limit" && i === 500)
              ? "user_real"
              : "mock-buyer-1",
          amount: i + 1,
          timestamp: i,
          status: scenario.startsWith("voided") ? "voided" : "valid",
        });
      }
      await ctx.db.insert("lotBidders", {
        lotId: lot._id,
        bidderId: "mock-buyer-1",
        number: 1,
      });
      await updateCounter(ctx, bidCounterName(lot._id), "total", 37, true);
      await ctx.db.patch("lots", lot._id, {
        currentPrice: 77000,
        winnerId: "user_real",
        settledAt: 123456,
        status: "sold",
      });
    });
    const numbersBefore = await t.run((ctx) =>
      ctx.db.query("lotBidders").collect()
    );
    const before = await t.run((ctx) => ctx.db.query("bids").collect());
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: [{ ...input, title: "Renamed" }],
    });
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toEqual(
      before
    );
    expect(await t.run((ctx) => ctx.db.get("lots", lot._id))).toMatchObject({
      title: "Renamed",
      currentPrice: 77000,
      winnerId: "user_real",
      settledAt: 123456,
      status: "sold",
    });
    expect(
      await t.run((ctx) => getCounter(ctx, bidCounterName(lot._id)))
    ).toMatchObject({ total: 37 });
    expect(await t.run((ctx) => ctx.db.query("lotBidders").collect())).toEqual(
      numbersBefore
    );
  });

  it("preserves history when bidder numbers exceed the cleanup limit", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "live", "wbt:auction:1");
    const input = buildLotInput(
      raw(),
      { role: "live", seedId: "wbt:auction:1" },
      0,
      1,
      1,
      []
    );
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: [input],
    });
    const [lot] = await t.run((ctx) => ctx.db.query("lots").collect());
    await t.run(async (ctx) => {
      for (let i = 0; i < 21; i++) {
        await ctx.db.insert("lotBidders", {
          lotId: lot._id,
          bidderId: `mock-${i.toString()}`,
          number: i + 1,
        });
      }
      await ctx.db.patch("lots", lot._id, { currentPrice: 77000 });
    });
    const before = await t.run((ctx) => ctx.db.query("lotBidders").collect());
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: [input],
    });
    expect(await t.run((ctx) => ctx.db.query("lotBidders").collect())).toEqual(
      before
    );
    expect(
      (await t.run((ctx) => ctx.db.get("lots", lot._id)))?.currentPrice
    ).toBe(77000);
  });

  it("cleans a complete history at the limit and rolls back a later invalid lot", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "live", "wbt:auction:1");
    const input = buildLotInput(
      raw(),
      { role: "live", seedId: "wbt:auction:1" },
      0,
      1,
      1,
      []
    );
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: [input],
    });
    const [lot] = await t.run((ctx) => ctx.db.query("lots").collect());
    await t.run(async (ctx) => {
      await ctx.db.insert("lotBidders", {
        lotId: lot._id,
        bidderId: "mock-buyer-1",
        number: 1,
      });
      for (let i = 0; i < 20; i++) {
        await ctx.db.insert("bids", {
          lotId: lot._id,
          bidderId: "mock-buyer-1",
          amount: i + 1,
          timestamp: i,
          status: "valid",
        });
      }
    });
    const before = await t.run((ctx) => ctx.db.query("bids").collect());
    await expect(
      t.mutation(internal.wbtImport.upsertLots, {
        auctionId: sale,
        lots: [input, { ...input, seedId: "invalid" }],
      })
    ).rejects.toThrow(/prefix/);
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toEqual(
      before
    );
    expect(
      await t.run((ctx) => ctx.db.query("lotBidders").collect())
    ).toHaveLength(1);
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: [input],
    });
    expect(
      await t.run((ctx) => ctx.db.query("lotBidders").collect())
    ).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
      0
    );
  });

  it("re-import replaces demo bids with the one winning bid on a sold lot", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "closed", "wbt:auction:2", 1);
    const closed = { role: "closed" as const, seedId: "wbt:auction:2" };
    const lots = [
      buildLotInput(
        raw({
          lotStatus: "sold",
          price: 50000,
          openingBid: 40000,
          bidCount: 3,
        }),
        closed,
        0,
        1,
        1,
        []
      ),
    ];
    await t.mutation(internal.wbtImport.upsertLots, { auctionId: sale, lots });
    await t.mutation(internal.wbtImport.upsertLots, { auctionId: sale, lots });
    const bids = await t.run((ctx) => ctx.db.query("bids").collect());
    expect(bids).toHaveLength(1);
    expect(bids[0].amount).toBe(50000);
    const numbered = await t.run((ctx) => ctx.db.query("lotBidders").collect());
    expect(numbered).toMatchObject([{ bidderId: bids[0].bidderId, number: 1 }]);
  });

  it("tags the winning bid of a re-imported sold lot with the lot's sale assignment", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "closed", "wbt:auction:2", 1);
    const closed = { role: "closed" as const, seedId: "wbt:auction:2" };
    const lots = [
      buildLotInput(
        raw({
          lotStatus: "sold",
          price: 50000,
          openingBid: 40000,
          bidCount: 3,
        }),
        closed,
        0,
        1,
        1,
        []
      ),
    ];
    await t.mutation(internal.wbtImport.upsertLots, { auctionId: sale, lots });
    const assignedAt = 1_800_000_000_000;
    await t.run(async (ctx) => {
      const lot = await ctx.db.query("lots").first();
      if (!lot) throw new Error("lot missing");
      await ctx.db.patch("lots", lot._id, { saleAssignedAt: assignedAt });
    });

    await t.mutation(internal.wbtImport.upsertLots, { auctionId: sale, lots });

    const bids = await t.run((ctx) => ctx.db.query("bids").collect());
    expect(bids).toHaveLength(1);
    expect(bids[0].saleAssignedAt).toBe(assignedAt);
  });

  it("records closed outcomes from real prices with one winning bid", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "closed", "wbt:auction:2", 1);
    const closed = { role: "closed" as const, seedId: "wbt:auction:2" };
    const lots = [
      buildLotInput(
        raw({
          bidwranglerItemId: 10,
          lotStatus: "sold",
          price: 265000,
          openingBid: 220000,
          bidCount: 4,
        }),
        closed,
        0,
        2,
        1,
        []
      ),
      buildLotInput(
        raw({
          bidwranglerItemId: 11,
          lotNumber: 2,
          lotStatus: "no_sale",
          price: 30000,
          openingBid: 30000,
          highestBid: 60000,
          bidCount: 11,
        }),
        closed,
        1,
        2,
        2,
        []
      ),
    ];
    await t.mutation(internal.wbtImport.upsertLots, { auctionId: sale, lots });
    await t.mutation(internal.wbtImport.upsertLots, { auctionId: sale, lots });

    const stored = await t.run((ctx) => ctx.db.query("lots").collect());
    const sold = stored.find((l) => l.seedId === "wbt:lot:10");
    const unsold = stored.find((l) => l.seedId === "wbt:lot:11");
    expect(sold).toMatchObject({ status: "sold", currentPrice: 265000 });
    expect(typeof sold?.winnerId).toBe("string");
    expect(unsold).toMatchObject({ status: "unsold", currentPrice: 60000 });
    expect(unsold?.winnerId).toBeUndefined();

    const bids = await t.run((ctx) => ctx.db.query("bids").collect());
    expect(bids).toHaveLength(1);
    expect(bids[0]).toMatchObject({ lotId: sold?._id, amount: 265000 });

    const soldCounter = await t.run((ctx) =>
      ctx.db
        .query("counters")
        .filter((q) => q.eq(q.field("name"), `bids:${String(sold?._id)}`))
        .unique()
    );
    expect(soldCounter?.total).toBe(4);
  });

  it("rejects bad input", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "live", "wbt:auction:1");
    const base = buildLotInput(
      raw(),
      { role: "live", seedId: "wbt:auction:1" },
      0,
      1,
      1,
      []
    );
    await expect(
      t.mutation(internal.wbtImport.upsertLots, {
        auctionId: sale,
        lots: Array.from({ length: 21 }, (_, i) => ({
          ...base,
          seedId: `wbt:lot:x${i.toString()}`,
        })),
      })
    ).rejects.toThrow(/At most/);
    await expect(
      t.mutation(internal.wbtImport.upsertLots, {
        auctionId: sale,
        lots: [{ ...base, seedId: "nope:1" }],
      })
    ).rejects.toThrow(/prefix/);
    await expect(
      t.mutation(internal.wbtImport.upsertLots, {
        auctionId: sale,
        lots: [{ ...base, category: "Spaceships" }],
      })
    ).rejects.toThrow(/Unknown category/);
    const plain = await t.run((ctx) =>
      ctx.db.insert("auctions", {
        title: "Plain",
        startTime: 1,
        endTime: 2,
        status: "draft",
        createdBy: "x",
        createdAt: 1,
        updatedAt: 1,
      })
    );
    await expect(
      t.mutation(internal.wbtImport.upsertLots, {
        auctionId: plain,
        lots: [base],
      })
    ).rejects.toThrow(/Not an imported sale/);
  });

  it("requires the seller before importing lots", async () => {
    const t = createTestContext();
    const sale = await t.run((ctx) =>
      ctx.db.insert("auctions", {
        title: "S",
        seedId: "wbt:auction:9",
        startTime: 1,
        endTime: 2,
        status: "draft",
        createdBy: "x",
        createdAt: 1,
        updatedAt: 1,
      })
    );
    await expect(
      t.mutation(internal.wbtImport.upsertLots, {
        auctionId: sale,
        lots: [
          buildLotInput(
            raw(),
            { role: "live", seedId: "wbt:auction:9" },
            0,
            1,
            1,
            []
          ),
        ],
      })
    ).rejects.toThrow(/ensureSeller/);
  });

  it("recalculates dashboard counters from the tables on finalize", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "closed", "wbt:auction:2", 1);
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: [
        buildLotInput(
          raw({
            lotStatus: "sold",
            price: 50000,
            openingBid: 40000,
            bidCount: 1,
          }),
          { role: "closed", seedId: "wbt:auction:2" },
          0,
          1,
          1,
          []
        ),
      ],
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("supportTickets", {
        userId: "u",
        subject: "s",
        message: "m",
        priority: "low",
        status: "open",
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("supportTickets", {
        userId: "u",
        subject: "s2",
        message: "m",
        priority: "low",
        status: "resolved",
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("profiles", {
        userId: "p",
        role: "buyer",
        isVerified: false,
        kycStatus: "pending",
        createdAt: 1,
        updatedAt: 1,
      });
    });
    await t.mutation(internal.wbtImport.finalizeImport, {});
    const counters = await t.run((ctx) => ctx.db.query("counters").collect());
    const total = (
      name: string,
      field: "total" | "open" | "pending" | "soldCount"
    ) => counters.find((c) => c.name === name)?.[field];
    expect(total("lots", "total")).toBe(1);
    expect(total("lots", "soldCount")).toBe(1);
    expect(total("bids", "total")).toBe(1);
    expect(total("support", "open")).toBe(1);
    expect(total("profiles", "pending")).toBe(1);
  });

  it("mints an upload url and finalizes counters", async () => {
    const t = createTestContext();
    const url = await t.mutation(internal.wbtImport.generateUploadUrl, {});
    expect(typeof url).toBe("string");
    await expect(
      t.mutation(internal.wbtImport.finalizeImport, {})
    ).resolves.toBeNull();
  });
});

describe("markShowcaseSellerDealer", () => {
  /**
   * Imports one live lot, then reverts the seller and the lot to the old
   * farming-business type (the state prod is in before the backfill).
   * @param t - Test context
   * @returns The lot id
   */
  async function importFarmingBusinessLot(t: TestContext): Promise<Id<"lots">> {
    const sale = await makeSale(t, "live", "wbt:auction:1");
    const photo = await storePhoto(t);
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: [
        buildLotInput(
          raw(),
          { role: "live", seedId: "wbt:auction:1" },
          0,
          1,
          1,
          [photo]
        ),
      ],
    });
    return await t.run(async (ctx) => {
      const seller = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", "wbt-seller"))
        .unique();
      if (!seller) throw new Error("no seller");
      await ctx.db.patch("profiles", seller._id, {
        sellerType: "farming_business",
      });
      const [lot] = await ctx.db.query("lots").collect();
      await ctx.db.patch("lots", lot._id, { sellerType: "farming_business" });
      return lot._id;
    });
  }

  it("makes the seller and its lots dealer, and is idempotent", async () => {
    const t = createTestContext();
    const lotId = await importFarmingBusinessLot(t);
    const other = await t.run((ctx) =>
      ctx.db.insert("lots", {
        title: "Someone else's",
        make: "Ford",
        model: "5000",
        year: 1990,
        operatingHours: 1,
        location: "x",
        description: "x",
        reservePrice: 1,
        startingPrice: 1,
        currentPrice: 1,
        minIncrement: 1,
        sellerId: "user_other",
        status: "pending_review",
        images: { additional: [] },
        sellerType: "farming_business",
      })
    );

    const first = await t.mutation(
      internal.wbtImport.markShowcaseSellerDealer,
      {}
    );
    expect(first).toEqual({ patchedLots: 1, done: true });
    const lot = await t.run((ctx) => ctx.db.get("lots", lotId));
    expect(lot?.sellerType).toBe("dealer");
    const untouched = await t.run((ctx) => ctx.db.get("lots", other));
    expect(untouched?.sellerType).toBe("farming_business");
    const seller = await t.run((ctx) =>
      ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", "wbt-seller"))
        .unique()
    );
    expect(seller?.sellerType).toBe("dealer");

    const second = await t.mutation(
      internal.wbtImport.markShowcaseSellerDealer,
      {}
    );
    expect(second).toEqual({ patchedLots: 0, done: true });
  });

  it("walks the seller's lots in batches with a cursor", async () => {
    const t = createTestContext();
    await importFarmingBusinessLot(t);
    await t.run(async (ctx) => {
      for (const title of ["Ford 5000", "John Deere 2140"]) {
        await ctx.db.insert("lots", {
          title,
          make: "x",
          model: "x",
          year: 1990,
          operatingHours: 1,
          location: "x",
          reservePrice: 1,
          startingPrice: 1,
          currentPrice: 1,
          minIncrement: 1,
          sellerId: "wbt-seller",
          status: "unsold",
          images: { additional: [] },
          sellerType: "farming_business",
        });
      }
    });

    let calls = 0;
    let patched = 0;
    let cursor: string | undefined;
    for (;;) {
      const result = await t.mutation(
        internal.wbtImport.markShowcaseSellerDealer,
        { batchSize: 1, cursor }
      );
      calls++;
      patched += result.patchedLots;
      if (result.done) {
        expect(result.cursor).toBeUndefined();
        break;
      }
      expect(result.cursor).toBeTypeOf("string");
      cursor = result.cursor;
    }
    expect(calls).toBeGreaterThanOrEqual(3);
    expect(patched).toBe(3);
    const lots = await t.run((ctx) => ctx.db.query("lots").collect());
    expect(lots.every((lot) => lot.sellerType === "dealer")).toBe(true);
  });

  it("labels the showcase seller Dealer on the lot page and the seller page", async () => {
    const t = createTestContext();
    const lotId = await importFarmingBusinessLot(t);
    const before = await t.query(api.auctions.getLotById, { lotId });
    expect(before).toMatchObject({ sellerLabel: "Private seller" });

    await t.mutation(internal.wbtImport.markShowcaseSellerDealer, {});

    const detail = await t.query(api.auctions.getLotById, { lotId });
    expect(detail).toMatchObject({
      sellerLabel: "Dealer",
      sellerSlug: "we-buy-tractors",
    });
    const page = await t.query(api.sellers.getSellerPage, {
      slug: "we-buy-tractors",
    });
    expect(page).toMatchObject({
      kind: "ok",
      seller: { sellerLabel: "Dealer", publicName: "We Buy Tractors" },
    });
  });
});

describe("retireOldDemo", () => {
  /**
   * Seeds an old demo lot and sale, a user lot, and an imported lot.
   * @param t - Test context
   * @returns The ids
   */
  async function seedOld(t: TestContext) {
    return await t.run(async (ctx) => {
      const base = {
        make: "m",
        model: "m",
        year: 2000,
        operatingHours: 1,
        location: "US",
        reservePrice: 1,
        startingPrice: 1,
        currentPrice: 1,
        minIncrement: 1,
        sellerId: "s",
        status: "assigned" as const,
        images: { additional: [] },
      };
      const old = await ctx.db.insert("lots", {
        ...base,
        title: "Old US lot",
        seedId: "jd-s780",
      });
      const user = await ctx.db.insert("lots", { ...base, title: "User lot" });
      const imported = await ctx.db.insert("lots", {
        ...base,
        title: "Imported",
        seedId: "wbt:lot:1",
      });
      await ctx.db.insert("bids", {
        lotId: old,
        bidderId: "mock-buyer-1",
        amount: 1,
        timestamp: 1,
      });
      await ctx.db.insert("proxy_bids", {
        lotId: old,
        bidderId: "mock-buyer-1",
        maxBid: 5,
        updatedAt: 1,
      });
      await ctx.db.insert("lotFlags", {
        lotId: old,
        reporterId: "r",
        reason: "other",
        status: "pending",
        createdAt: 1,
      });
      const feeId = await ctx.db.insert("platformFees", {
        name: "f",
        feeType: "percentage",
        value: 0.1,
        appliesTo: "buyer",
        isActive: false,
        visibleToBuyer: true,
        visibleToSeller: true,
        sortOrder: 1,
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("lotFees", {
        lotId: old,
        feeId,
        feeName: "f",
        appliedTo: "buyer",
        feeType: "percentage",
        rate: 0.1,
        salePrice: 1,
        calculatedAmount: 0.1,
        createdAt: 1,
      });
      const oldSale = await ctx.db.insert("auctions", {
        title: "Telehandler Closeout",
        startTime: 1,
        endTime: 2,
        status: "closed",
        createdBy: "x",
        createdAt: 1,
        updatedAt: 1,
      });
      const userSale = await ctx.db.insert("auctions", {
        title: "My own sale",
        startTime: 1,
        endTime: 2,
        status: "draft",
        createdBy: "x",
        createdAt: 1,
        updatedAt: 1,
      });
      return { old, user, imported, oldSale, userSale };
    });
  }

  it("lists but does not delete by default", async () => {
    const t = createTestContext();
    const ids = await seedOld(t);
    const report = await t.mutation(internal.wbtImport.retireOldDemo, {});
    expect(report.applied).toBe(false);
    expect(report.rows.map((r) => r.id).sort()).toEqual(
      [ids.old, ids.oldSale].sort()
    );
    expect(await t.run((ctx) => ctx.db.get("lots", ids.old))).not.toBeNull();
  });

  it("keeps an old demo lot a real buyer has a payment on (and its sale)", async () => {
    const t = createTestContext();
    const ids = await seedOld(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", ids.old, {
        auctionId: ids.oldSale,
        status: "sold",
        winnerId: "real-buyer",
      });
      await ctx.db.insert("lotPayments", {
        lotId: ids.old,
        buyerId: "real-buyer",
        sellerId: "s",
        reference: "AB-KEPT1",
        bid: 1,
        premium: 0,
        vat: 0,
        total: 1,
        depositCredit: 0,
        amountDue: 1,
        status: "awaiting",
        payBy: 2,
        createdAt: 1,
        updatedAt: 1,
      });
    });

    const dry = await t.mutation(internal.wbtImport.retireOldDemo, {});
    const report = await t.mutation(internal.wbtImport.retireOldDemo, {
      apply: true,
    });

    expect(dry.keptWithPayment).toBe(1);
    expect(report.keptWithPayment).toBe(1);
    expect(report.rows).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get("lots", ids.old))).not.toBeNull();
    expect(
      await t.run((ctx) => ctx.db.query("lotPayments").collect())
    ).toHaveLength(1);
    expect(
      await t.run((ctx) => ctx.db.get("auctions", ids.oldSale))
    ).not.toBeNull();
  });

  it("keeps an old demo lot a real buyer has a payment on (and its sale)", async () => {
    const t = createTestContext();
    const ids = await seedOld(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", ids.old, {
        auctionId: ids.oldSale,
        status: "sold",
        winnerId: "real-buyer",
      });
      await ctx.db.insert("lotPayments", {
        lotId: ids.old,
        buyerId: "real-buyer",
        sellerId: "s",
        reference: "AB-KEPT1",
        bid: 1,
        premium: 0,
        vat: 0,
        total: 1,
        depositCredit: 0,
        amountDue: 1,
        status: "awaiting",
        payBy: 2,
        createdAt: 1,
        updatedAt: 1,
      });
    });

    const dry = await t.mutation(internal.wbtImport.retireOldDemo, {});
    const report = await t.mutation(internal.wbtImport.retireOldDemo, {
      apply: true,
    });

    expect(dry.keptWithPayment).toBe(1);
    expect(report.keptWithPayment).toBe(1);
    expect(report.rows).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get("lots", ids.old))).not.toBeNull();
    expect(
      await t.run((ctx) => ctx.db.query("lotPayments").collect())
    ).toHaveLength(1);
    expect(
      await t.run((ctx) => ctx.db.get("auctions", ids.oldSale))
    ).not.toBeNull();
  });

  it("leaves an old-titled sale alone while it still holds another lot", async () => {
    const t = createTestContext();
    const ids = await seedOld(t);
    await t.run((ctx) =>
      ctx.db.patch("lots", ids.user, { auctionId: ids.oldSale })
    );
    const report = await t.mutation(internal.wbtImport.retireOldDemo, {
      apply: true,
    });
    expect(report.rows.map((r) => r.id)).toEqual([ids.old]);
    expect(
      await t.run((ctx) => ctx.db.get("auctions", ids.oldSale))
    ).not.toBeNull();
  });

  it("deletes only old demo rows when applied", async () => {
    const t = createTestContext();
    const ids = await seedOld(t);
    const report = await t.mutation(internal.wbtImport.retireOldDemo, {
      apply: true,
    });
    expect(report.applied).toBe(true);
    expect(await t.run((ctx) => ctx.db.get("lots", ids.old))).toBeNull();
    expect(
      await t.run((ctx) => ctx.db.get("auctions", ids.oldSale))
    ).toBeNull();
    expect(await t.run((ctx) => ctx.db.get("lots", ids.user))).not.toBeNull();
    expect(
      await t.run((ctx) => ctx.db.get("lots", ids.imported))
    ).not.toBeNull();
    expect(
      await t.run((ctx) => ctx.db.get("auctions", ids.userSale))
    ).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
      0
    );
    expect(
      await t.run((ctx) => ctx.db.query("lotBidders").collect())
    ).toHaveLength(0);
    expect(
      await t.run((ctx) => ctx.db.query("lotFees").collect())
    ).toHaveLength(0);
  });
});

describe("wbtDemo", () => {
  /**
   * Imports `count` live lots with real photos.
   * @param t - Test context
   * @param count - How many lots
   * @returns The sale id
   */
  async function importLive(t: TestContext, count: number) {
    const sale = await makeSale(t, "live", "wbt:auction:1");
    const photo = await storePhoto(t);
    const lots = Array.from({ length: count }, (_, i) =>
      buildLotInput(
        raw({
          bidwranglerItemId: 100 + i,
          lotNumber: i + 1,
          title: `Tractor ${i.toString()}`,
        }),
        { role: "live", seedId: "wbt:auction:1" },
        i,
        count,
        i + 1,
        [photo, photo, photo, photo]
      )
    );
    for (let i = 0; i < lots.length; i += 10) {
      await t.mutation(internal.wbtImport.upsertLots, {
        auctionId: sale,
        lots: lots.slice(i, i + 10),
      });
    }
    return sale;
  }

  it.each(["valid", "voided"] as const)(
    "preserves stored bidder numbers when a %s real bid remains",
    async (status) => {
      const t = createTestContext();
      const sale = await importLive(t, 1);
      const lot = await t.run((ctx) => ctx.db.query("lots").first());
      if (!lot) throw new Error("Missing lot");
      await t.run(async (ctx) => {
        for (const [bidderId, bidStatus] of [
          ["mock-buyer-1", "valid"],
          ["real-buyer", status],
        ] as const) {
          await insertBid(ctx, {
            lotId: lot._id,
            bidderId,
            amount: 120000,
            timestamp: bidderId === "real-buyer" ? 2 : 1,
            status: bidStatus,
          });
        }
      });
      await t.mutation(internal.wbtDemo.retimeBatch, {
        auctionId: sale,
        role: "upcoming",
        startTime: 10000,
        endTime: 20000,
        status: "published",
        cursor: null,
      });
      const rows = await t.run((ctx) => ctx.db.query("lotBidders").collect());
      expect(rows.find((row) => row.bidderId === "real-buyer")?.number).toBe(2);
      if (status === "valid") {
        const full = await t.query(api.auctions.getLotBidHistory, {
          lotId: lot._id,
        });
        const preview = await t.query(api.auctions.getLotBidHistory, {
          lotId: lot._id,
          preview: true,
        });
        expect(full.bids[0].label).toBe("Bidder 2");
        expect(preview.bids[0].label).toBe("Bidder 2");
      }
    }
  );

  it("does not rewrite a real leader when no demo bid is removed", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId: lot._id,
        bidderId: "old",
        amount: 500000,
        timestamp: 1,
        status: "valid",
      });
      await ctx.db.insert("bids", {
        lotId: lot._id,
        bidderId: "current",
        amount: 50000,
        timestamp: 2,
        status: "valid",
      });
      await ctx.db.patch("lots", lot._id, {
        currentPrice: 50000,
        winnerId: "current",
      });
    });
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    expect(await t.run((ctx) => ctx.db.get("lots", lot._id))).toMatchObject({
      currentPrice: 50000,
      winnerId: "current",
    });
  });

  it("does not rerank a stamped lot without deleting a demo bid", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lot._id, {
        saleAssignedAt: 42,
        currentPrice: 100,
        winnerId: "stored",
      });
      await ctx.db.insert("bids", {
        lotId: lot._id,
        saleAssignedAt: 42,
        bidderId: "ranked",
        amount: 200,
        timestamp: 1,
        status: "valid",
      });
    });
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    expect(await t.run((ctx) => ctx.db.get("lots", lot._id))).toMatchObject({
      currentPrice: 100,
      winnerId: "stored",
    });
  });

  it("ranks ordinary ties by earlier bid and clears numbers for unnumbered retained voided demo history", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lot._id, {
        saleAssignedAt: 42,
        currentPrice: 900,
        winnerId: "mock-buyer-1",
      });
      for (const [bidderId, amount, timestamp, status] of [
        ["earlier", 500, 1, "valid"],
        ["later", 500, 2, "valid"],
        ["mock-buyer-1", 900, 3, "valid"],
      ] as const)
        await insertBid(ctx, {
          lotId: lot._id,
          saleAssignedAt: 42,
          bidderId,
          amount,
          timestamp,
          status,
        });
      await ctx.db.insert("bids", {
        lotId: lot._id,
        saleAssignedAt: 42,
        bidderId: "mock-buyer-2",
        amount: 1000,
        timestamp: 4,
        status: "voided",
      });
    });
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    const state = await t.run(async (ctx) => ({
      lot: await ctx.db.get("lots", lot._id),
      bids: await ctx.db.query("bids").collect(),
      numbers: await ctx.db.query("lotBidders").collect(),
    }));
    expect(state.lot).toMatchObject({ currentPrice: 500, winnerId: "earlier" });
    expect(state.bids.some((bid) => bid.bidderId === "mock-buyer-2")).toBe(
      true
    );
    expect(state.numbers).toHaveLength(0);
  });

  it("resets an unstamped demo leader with only voided real history", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      await insertBid(ctx, {
        lotId: lot._id,
        bidderId: "real-void",
        amount: 100,
        timestamp: 1,
        status: "voided",
      });
      await insertBid(ctx, {
        lotId: lot._id,
        bidderId: "mock-buyer-1",
        amount: 200,
        timestamp: 2,
        status: "valid",
      });
      await ctx.db.patch("lots", lot._id, {
        status: "sold",
        currentPrice: 200,
        winnerId: "mock-buyer-1",
      });
    });
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    const state = await t.run(async (ctx) => ({
      lot: await ctx.db.get("lots", lot._id),
      bids: await ctx.db.query("bids").collect(),
      numbers: await ctx.db.query("lotBidders").collect(),
    }));
    expect(state.lot?.status).toBe("assigned");
    expect(state.lot?.winnerId).toBeUndefined();
    expect(state.bids.map((bid) => bid.bidderId)).toEqual(["real-void"]);
    expect(state.numbers.some((row) => row.bidderId === "real-void")).toBe(
      true
    );
  });

  it("holds ambiguous unstamped mixed history before changing bids, watchers or lot", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId: lot._id,
        bidderId: "old-real",
        amount: 500000,
        timestamp: 1,
        status: "valid",
      });
      await ctx.db.insert("bids", {
        lotId: lot._id,
        bidderId: "mock-buyer-1",
        amount: 60000,
        timestamp: 2,
        status: "valid",
      });
      await ctx.db.insert("watchlist", {
        lotId: lot._id,
        userId: "mock-buyer-1",
      });
    });
    const before = await t.run(async (ctx) => ({
      lot: await ctx.db.get("lots", lot._id),
      bids: await ctx.db.query("bids").collect(),
      watches: await ctx.db.query("watchlist").collect(),
    }));
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    const after = await t.run(async (ctx) => ({
      lot: await ctx.db.get("lots", lot._id),
      bids: await ctx.db.query("bids").collect(),
      watches: await ctx.db.query("watchlist").collect(),
    }));
    expect(after).toEqual(before);
  });

  it("ranks the current stamped real bids, including proxy ties, and retains voided history and numbers", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lot._id, {
        saleAssignedAt: 42,
        currentPrice: 90000,
        winnerId: "mock-buyer-1",
      });
      for (const bid of [
        {
          bidderId: "old",
          amount: 500000,
          timestamp: 1,
          saleAssignedAt: 41,
          status: "valid" as const,
        },
        {
          bidderId: "real-a",
          amount: 50000,
          timestamp: 2,
          saleAssignedAt: 42,
          status: "valid" as const,
        },
        {
          bidderId: "real-b",
          amount: 50000,
          timestamp: 3,
          saleAssignedAt: 42,
          status: "valid" as const,
          winsTie: true,
        },
        {
          bidderId: "real-c",
          amount: 40000,
          timestamp: 4,
          saleAssignedAt: 42,
          status: "valid" as const,
        },
        {
          bidderId: "real-void",
          amount: 80000,
          timestamp: 5,
          saleAssignedAt: 42,
          status: "voided" as const,
        },
        {
          bidderId: "mock-buyer-1",
          amount: 90000,
          timestamp: 6,
          saleAssignedAt: 42,
          status: "valid" as const,
        },
        {
          bidderId: "mock-buyer-2",
          amount: 95000,
          timestamp: 7,
          saleAssignedAt: 42,
          status: "voided" as const,
        },
      ])
        await insertBid(ctx, { lotId: lot._id, ...bid });
    });
    const beforeNumbers = await t.run((ctx) =>
      ctx.db.query("lotBidders").collect()
    );
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    const state = await t.run(async (ctx) => ({
      lot: await ctx.db.get("lots", lot._id),
      bids: await ctx.db.query("bids").collect(),
      numbers: await ctx.db.query("lotBidders").collect(),
      counter: await getCounter(ctx, bidCounterName(lot._id)),
    }));
    expect(state.lot).toMatchObject({
      currentPrice: 50000,
      winnerId: "real-b",
    });
    expect(state.bids.map((bid) => bid.bidderId)).toContain("mock-buyer-2");
    expect(state.bids.map((bid) => bid.bidderId)).toContain("real-void");
    expect(state.numbers).toEqual(beforeNumbers);
    expect(state.counter?.total).toBe(3);
  });

  it("preserves voided demo history and corrects an assigned real leader", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lot._id, { saleAssignedAt: 42 });
      for (const [bidderId, amount, status] of [
        ["real-buyer", 50000, "valid"],
        ["mock-buyer-1", 60000, "valid"],
        ["mock-buyer-2", 70000, "voided"],
      ] as const) {
        await ctx.db.insert("bids", {
          lotId: lot._id,
          saleAssignedAt: 42,
          bidderId,
          amount,
          timestamp: amount,
          status,
        });
      }
      await ctx.db.patch("lots", lot._id, {
        currentPrice: 60000,
        winnerId: "mock-buyer-1",
      });
    });
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    const state = await t.run(async (ctx) => ({
      lot: await ctx.db.get("lots", lot._id),
      bids: await ctx.db.query("bids").collect(),
    }));
    expect(state.lot).toMatchObject({
      currentPrice: 50000,
      winnerId: "real-buyer",
    });
    expect(state.bids.map((bid) => bid.bidderId).sort()).toEqual([
      "mock-buyer-2",
      "real-buyer",
    ]);
  });

  it("leaves the lot and its history untouched when the watcher scan fills", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId: lot._id,
        bidderId: "mock-buyer-1",
        amount: 123,
        timestamp: 1,
      });
      for (let i = 0; i < 500; i++)
        await ctx.db.insert("watchlist", {
          lotId: lot._id,
          userId: `watcher-${String(i)}`,
        });
    });
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    expect(await t.run((ctx) => ctx.db.get("lots", lot._id))).toEqual(lot);
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
      1
    );
    expect(
      await t.run((ctx) => ctx.db.query("watchlist").collect())
    ).toHaveLength(500);
  });

  it("holds the lot when 500 demo bids precede unnumbered real history", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      for (let i = 0; i <= 500; i++) {
        await ctx.db.insert("bids", {
          lotId: lot._id,
          bidderId: i === 500 ? "real-buyer" : "mock-buyer-1",
          amount: 120000,
          timestamp: i,
          status: "valid",
        });
      }
      await ctx.db.insert("lotBidders", {
        lotId: lot._id,
        bidderId: "mock-buyer-1",
        number: 1,
      });
    });
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    const rows = await t.run((ctx) => ctx.db.query("lotBidders").collect());
    expect(rows).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
      501
    );
  });

  it("does not clear an overflowing bidder-number scan", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId: lot._id,
        bidderId: "mock-buyer-1",
        amount: 120000,
        timestamp: 1,
      });
      for (let i = 1; i <= 502; i++) {
        await ctx.db.insert("lotBidders", {
          lotId: lot._id,
          bidderId: i === 502 ? "real-buyer" : `mock-buyer-${String(i)}`,
          number: i,
        });
      }
    });
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    const rows = await t.run((ctx) => ctx.db.query("lotBidders").collect());
    expect(rows).toHaveLength(502);
    expect(rows.find((row) => row.bidderId === "real-buyer")?.number).toBe(502);
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
      1
    );
  });

  it.each([
    { bidCount: 499, numberCount: 1, remaining: 0 },
    { bidCount: 500, numberCount: 1, remaining: 500 },
    { bidCount: 1, numberCount: 500, remaining: 0 },
    { bidCount: 1, numberCount: 501, remaining: 1 },
  ])(
    "handles exact scan boundaries: $bidCount bids and $numberCount numbers",
    async ({ bidCount, numberCount, remaining }) => {
      const t = createTestContext();
      const sale = await importLive(t, 1);
      const lot = await t.run((ctx) => ctx.db.query("lots").first());
      if (!lot) throw new Error("Missing lot");
      await t.run(async (ctx) => {
        for (let i = 0; i < bidCount; i++)
          await ctx.db.insert("bids", {
            lotId: lot._id,
            bidderId: "mock-buyer-1",
            amount: 120000,
            timestamp: i,
          });
        for (let i = 0; i < numberCount; i++)
          await ctx.db.insert("lotBidders", {
            lotId: lot._id,
            bidderId: `mock-buyer-${String(i + 1)}`,
            number: i + 1,
          });
      });
      await t.mutation(internal.wbtDemo.retimeBatch, {
        auctionId: sale,
        role: "upcoming",
        startTime: 10000,
        endTime: 20000,
        status: "published",
        cursor: null,
      });
      expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
        remaining
      );
      expect(
        await t.run((ctx) => ctx.db.query("lotBidders").collect())
      ).toHaveLength(remaining ? numberCount : 0);
    }
  );

  it("uses consistent fallback labels for partly numbered real history", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lot._id, { saleAssignedAt: 42 });
      for (const [i, bidderId] of [
        "mock-buyer-1",
        "real-a",
        "real-b",
        "real-a",
        "real-a",
        "real-a",
        "real-a",
      ].entries()) {
        await ctx.db.insert("bids", {
          lotId: lot._id,
          saleAssignedAt: 42,
          bidderId,
          amount: 120000 + i,
          timestamp: i + 1,
          status: "valid",
        });
      }
      await ctx.db.insert("lotBidders", {
        lotId: lot._id,
        bidderId: "mock-buyer-1",
        number: 1,
      });
      await ctx.db.insert("lotBidders", {
        lotId: lot._id,
        bidderId: "real-a",
        number: 2,
      });
    });
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    const full = await t.query(api.auctions.getLotBidHistory, {
      lotId: lot._id,
    });
    const preview = await t.query(api.auctions.getLotBidHistory, {
      lotId: lot._id,
      preview: true,
    });
    expect(preview.bids[0].label).toBe("Bidder 1");
    expect(full.bids[0].label).toBe("Bidder 1");
    expect(full.bids.find((bid) => bid.timestamp === 3)?.label).toBe(
      "Bidder 2"
    );
  });

  it("does not decorate partially numbered voided demo history", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      await insertBid(ctx, {
        lotId: lot._id,
        bidderId: "mock-buyer-1",
        amount: 100,
        timestamp: 1,
        status: "voided",
      });
      await ctx.db.insert("bids", {
        lotId: lot._id,
        bidderId: "mock-buyer-2",
        amount: 200,
        timestamp: 2,
        status: "voided",
      });
    });
    expect(
      await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale })
    ).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
      2
    );
  });

  it("does not mix new stored bidder numbers with unnumbered voided history", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run((ctx) =>
      ctx.db.insert("bids", {
        lotId: lot._id,
        bidderId: "mock-buyer-1",
        amount: 100,
        timestamp: 1,
        status: "voided",
      })
    );
    expect(
      await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale })
    ).toBe(0);
    expect(
      await t.run((ctx) => ctx.db.query("lotBidders").collect())
    ).toHaveLength(0);
  });

  it.each(["voided real", "proxy", "overflow numbers"] as const)(
    "holds decoration for %s",
    async (reason) => {
      const t = createTestContext();
      const sale = await importLive(t, 1);
      const lot = await t.run((ctx) => ctx.db.query("lots").first());
      if (!lot) throw new Error("Missing lot");
      await t.run(async (ctx) => {
        if (reason === "voided real")
          await insertBid(ctx, {
            lotId: lot._id,
            bidderId: "real",
            amount: 100,
            timestamp: 1,
            status: "voided",
          });
        if (reason === "proxy")
          await ctx.db.insert("proxy_bids", {
            lotId: lot._id,
            bidderId: "real",
            maxBid: 1000,
            updatedAt: 1,
          });
        if (reason === "overflow numbers") {
          await insertBid(ctx, {
            lotId: lot._id,
            bidderId: "mock-buyer-1",
            amount: 100,
            timestamp: 1,
            status: "voided",
          });
          for (let i = 2; i <= 501; i++)
            await ctx.db.insert("lotBidders", {
              lotId: lot._id,
              bidderId: `mock-other-${String(i)}`,
              number: i,
            });
        }
      });
      expect(
        await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale })
      ).toBe(0);
      expect(await t.run((ctx) => ctx.db.get("lots", lot._id))).toEqual(lot);
    }
  );

  it.each([
    { count: 494, decorated: 1 },
    { count: 495, decorated: 0 },
  ])(
    "handles $count watchers before six planned additions",
    async ({ count, decorated }) => {
      const t = createTestContext();
      const sale = await importLive(t, 1);
      const lot = await t.run((ctx) => ctx.db.query("lots").first());
      if (!lot) throw new Error("Missing lot");
      await t.run(async (ctx) => {
        for (let i = 0; i < count; i++)
          await ctx.db.insert("watchlist", {
            lotId: lot._id,
            userId: `real-${String(i)}`,
          });
        await updateCounter(
          ctx,
          watcherCounterName(lot._id),
          "total",
          count,
          true
        );
      });
      expect(
        await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale })
      ).toBe(decorated);
      const state = await t.run(async (ctx) => ({
        lot: await ctx.db.get("lots", lot._id),
        watchers: await ctx.db.query("watchlist").collect(),
        bids: await ctx.db.query("bids").collect(),
        counter: await getCounter(ctx, watcherCounterName(lot._id)),
      }));
      expect(state.watchers).toHaveLength(decorated ? 500 : 495);
      expect(state.counter?.total).toBe(decorated ? 500 : 495);
      if (!decorated) {
        expect(state.lot).toEqual(lot);
        expect(state.bids).toHaveLength(0);
      }
    }
  );

  it("does not decorate when existing watchers fill the bounded scan", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      for (let i = 0; i < 600; i++)
        await ctx.db.insert("watchlist", {
          lotId: lot._id,
          userId: `real-${String(i)}`,
        });
    });
    expect(
      await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale })
    ).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
      0
    );
    expect(await t.run((ctx) => ctx.db.get("lots", lot._id))).toEqual(lot);
  });

  it("does not decorate when a full voided page can hide a later real bid", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const lot = await t.run((ctx) => ctx.db.query("lots").first());
    if (!lot) throw new Error("Missing lot");
    await t.run(async (ctx) => {
      for (let i = 0; i < 500; i++)
        await insertBid(ctx, {
          lotId: lot._id,
          bidderId: "mock-buyer-1",
          amount: 100,
          timestamp: i,
          status: "voided",
        });
      await ctx.db.insert("bids", {
        lotId: lot._id,
        bidderId: "real",
        amount: 200,
        timestamp: 501,
        status: "valid",
      });
    });
    expect(
      await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale })
    ).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
      501
    );
  });

  it("decorates again after a demo bid is voided and retimed", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    expect(
      await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale })
    ).toBe(1);
    await t.run(async (ctx) => {
      const bid = await ctx.db.query("bids").first();
      if (!bid) throw new Error("Missing demo bid");
      await ctx.db.patch("bids", bid._id, { status: "voided" });
    });
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    expect(
      await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale })
    ).toBe(1);
    const bids = await t.run((ctx) => ctx.db.query("bids").collect());
    expect(bids.some((bid) => bid.status === "voided")).toBe(true);
    expect(bids.some((bid) => bid.status === "valid")).toBe(true);
    const state = await t.run(async (ctx) => {
      const lot = await ctx.db.query("lots").first();
      if (!lot) throw new Error("Missing lot");
      return {
        lot,
        numbers: await ctx.db.query("lotBidders").collect(),
        counter: await getCounter(ctx, bidCounterName(lot._id)),
      };
    });
    const valid = bids.filter((bid) => bid.status === "valid");
    expect(state.counter?.total).toBe(valid.length);
    expect(state.lot.currentPrice).toBe(
      Math.max(...valid.map((bid) => bid.amount))
    );
    expect(
      bids.every((bid) =>
        state.numbers.some((row) => row.bidderId === bid.bidderId)
      )
    ).toBe(true);
  });

  it("tags demo bids with the lot's current sale assignment", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 3);
    const assignedAt = 1_800_000_000_000;
    await t.run(async (ctx) => {
      const lots = await ctx.db.query("lots").collect();
      for (const lot of lots) {
        if (lot.auctionId !== sale) continue;
        await ctx.db.patch("lots", lot._id, { saleAssignedAt: assignedAt });
      }
    });

    const decorated = await t.mutation(internal.wbtDemo.seedLiveDemo, {
      auctionId: sale,
    });

    expect(decorated).toBeGreaterThan(0);
    const bids = await t.run((ctx) => ctx.db.query("bids").collect());
    expect(bids.length).toBeGreaterThan(0);
    for (const bid of bids) {
      expect(bid.saleAssignedAt).toBe(assignedAt);
    }
  });

  it("only decorates good machines: 4+ photos and no non-runner or spares", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "live", "wbt:auction:1");
    const photo = await storePhoto(t);
    const four = [photo, photo, photo, photo];
    const specs: [string, string[]][] = [
      ["John Deere 6130", four],
      ["Tractor Loader - NON RUNNER", four],
      ["Case 580 for spares", four],
      ["Ford 5000 (two photos)", [photo, photo]],
    ];
    const lots = specs.map(([title, photos], i) =>
      buildLotInput(
        raw({ bidwranglerItemId: 300 + i, lotNumber: i + 1, title }),
        { role: "live", seedId: "wbt:auction:1" },
        i,
        specs.length,
        i + 1,
        photos
      )
    );
    await t.mutation(internal.wbtImport.upsertLots, { auctionId: sale, lots });
    const decorated = await t.mutation(internal.wbtDemo.seedLiveDemo, {
      auctionId: sale,
    });
    expect(decorated).toBe(1);
    const bids = await t.run((ctx) => ctx.db.query("bids").collect());
    const biddedTitles = await Promise.all(
      [...new Set(bids.map((b) => b.lotId))].map(
        async (id) => (await t.run((ctx) => ctx.db.get("lots", id)))?.title
      )
    );
    expect(biddedTitles).toEqual(["John Deere 6130"]);
  });

  it("gives only the featured lot 8 demo bids ending at start + 8 increments", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 30);
    const assignedAt = 1_800_000_000_000;
    await t.run(async (ctx) => {
      for (const lot of await ctx.db.query("lots").collect()) {
        await ctx.db.patch("lots", lot._id, { saleAssignedAt: assignedAt });
      }
    });

    expect(
      await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale })
    ).toBe(12);

    const lots = await t.run((ctx) => ctx.db.query("lots").collect());
    const bids = await t.run((ctx) => ctx.db.query("bids").collect());
    const watchers = await t.run((ctx) => ctx.db.query("watchlist").collect());
    const bidsOn = (lotId: Id<"lots">) =>
      bids.filter((bid) => bid.lotId === lotId);
    const watchersOn = (lotId: Id<"lots">) =>
      watchers.filter((row) => row.lotId === lotId);

    const decorated = lots.filter((lot) => bidsOn(lot._id).length > 0);
    const featured = decorated.filter(
      (lot) => bidsOn(lot._id).length === FEATURED_DEMO_BID_COUNT
    );
    expect(featured).toHaveLength(1);
    const [top] = featured;
    expect(FEATURED_DEMO_BID_COUNT).toBe(8);

    const featuredAmounts = bidsOn(top._id)
      .map((bid) => bid.amount)
      .sort((a, b) => a - b);
    expect(featuredAmounts).toEqual(
      Array.from(
        { length: 8 },
        (_, k) => top.startingPrice + top.minIncrement * (k + 1)
      )
    );
    expect(top.currentPrice).toBe(top.startingPrice + 8 * top.minIncrement);
    for (const bid of bidsOn(top._id)) {
      expect(bid.saleAssignedAt).toBe(assignedAt);
      expect(bid.bidderId.startsWith("mock-")).toBe(true);
    }
    expect(watchersOn(top._id)).toHaveLength(6);

    // The other eleven lots keep the default plan for positions 1 to 11
    // (2 + position % 3 bids), so the spread of counts is unchanged.
    const otherCounts = decorated
      .filter((lot) => lot._id !== top._id)
      .map((lot) => bidsOn(lot._id).length)
      .sort((a, b) => a - b);
    expect(otherCounts).toEqual([2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4]);
  });

  it("seedLiveDemo creates no notifications, lot fees or lot payments", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 30);
    const countRows = () =>
      t.run(async (ctx) => ({
        notifications: (await ctx.db.query("notifications").collect()).length,
        lotFees: (await ctx.db.query("lotFees").collect()).length,
        lotPayments: (await ctx.db.query("lotPayments").collect()).length,
      }));

    const before = await countRows();
    await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale });
    expect(await countRows()).toEqual(before);
  });

  it("repeated reset and reseed keeps one featured history with no duplicates", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 30);
    const end = Date.now() + 6 * MS_PER_DAY;
    // Demo bids on 12 lots: 8 on the featured lot, then 3, 4, 2, 3, 4, 2, 3,
    // 4, 2, 3 and 4 (positions 1 to 11). Watchers are not counted here.
    const expectedBidRows = 8 + 34;

    for (let cycle = 0; cycle < 3; cycle++) {
      // The weekly reset re-times the sale, which resets every open lot
      // (scheduleRetime and retimeBatch run the same reset as the cron).
      await t.mutation(internal.wbtDemo.retimeBatch, {
        auctionId: sale,
        role: "live",
        startTime: Date.now() - 2 * MS_PER_DAY,
        endTime: end,
        status: "published",
        cursor: null,
      });
      expect(
        await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale })
      ).toBe(12);

      const bids = await t.run((ctx) => ctx.db.query("bids").collect());
      expect(bids).toHaveLength(expectedBidRows);
      // One stored number for each bidder of each lot, none left from before.
      const numbered = await t.run((ctx) =>
        ctx.db.query("lotBidders").collect()
      );
      expect(
        numbered.map((row) => `${row.lotId}|${row.bidderId}`).sort()
      ).toEqual(
        [...new Set(bids.map((bid) => `${bid.lotId}|${bid.bidderId}`))].sort()
      );
      expect(
        new Set(bids.map((bid) => `${bid.lotId}|${bid.amount.toString()}`)).size
      ).toBe(bids.length);

      const watchers = await t.run((ctx) =>
        ctx.db.query("watchlist").collect()
      );
      expect(
        new Set(watchers.map((row) => `${row.userId}|${row.lotId}`)).size
      ).toBe(watchers.length);

      // The bid counter of every decorated lot matches its bid rows.
      const lots = await t.run((ctx) => ctx.db.query("lots").collect());
      for (const lot of lots) {
        const rows = bids.filter((bid) => bid.lotId === lot._id);
        if (rows.length === 0) continue;
        const counter = await t.run((ctx) =>
          getCounter(ctx, bidCounterName(lot._id))
        );
        expect(counter?.total).toBe(rows.length);
      }
      const featuredRows = lots
        .map((lot) => ({
          lot,
          count: bids.filter((bid) => bid.lotId === lot._id).length,
        }))
        .filter((entry) => entry.count === FEATURED_DEMO_BID_COUNT);
      expect(featuredRows).toHaveLength(1);
    }
  });

  it("decorates a few live lots with demo bids and watchers, then resets them", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 30);
    await t.run(async (ctx) => {
      for (const lot of await ctx.db.query("lots").collect())
        await ctx.db.patch("lots", lot._id, { saleAssignedAt: 42 });
    });
    const decorated = await t.mutation(internal.wbtDemo.seedLiveDemo, {
      auctionId: sale,
    });
    expect(decorated).toBe(12);
    // Running again decorates nothing new (lots already have bids).
    expect(
      await t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: sale })
    ).toBe(0);

    const bids = await t.run((ctx) => ctx.db.query("bids").collect());
    expect(bids.length).toBeGreaterThanOrEqual(24);
    expect(bids.every((b) => b.bidderId.startsWith("mock-"))).toBe(true);

    // A real bid on one lot: the reset must leave that lot alone.
    const bidLot = bids[0].lotId;
    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId: bidLot,
        saleAssignedAt: 42,
        bidderId: "user_real",
        amount: 999999,
        timestamp: Date.now(),
        status: "valid",
      });
      await ctx.db.patch("lots", bidLot, { currentPrice: 999999 });
    });

    await t.run(async (ctx) => {
      for (const lot of await ctx.db.query("lots").collect()) {
        await ctx.db.patch("lots", lot._id, { closingSoonNotifiedAt: 1 });
      }
    });
    const end = Date.now() + 6 * MS_PER_DAY;

    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,

      role: "live",

      startTime: Date.now() - 2 * MS_PER_DAY,
      endTime: end,
      status: "published",
      cursor: null,
    });
    const after = await t.run((ctx) => ctx.db.query("bids").collect());
    expect(after.filter((b) => b.bidderId.startsWith("mock-"))).toHaveLength(0);
    expect(after.filter((b) => b.bidderId === "user_real")).toHaveLength(1);
    // Numbers go with the deleted demo bids, or they would not match the rest.
    expect(await t.run((ctx) => ctx.db.query("lotBidders").collect())).toEqual(
      []
    );
    const lots = await t.run((ctx) => ctx.db.query("lots").collect());
    for (const lot of lots) {
      if (lot._id === bidLot) expect(lot.currentPrice).toBe(999999);
      else expect(lot.currentPrice).toBe(lot.startingPrice);
    }
    const watchers = await t.run((ctx) => ctx.db.query("watchlist").collect());
    expect(watchers).toHaveLength(0);
    const auction = await t.run((ctx) => ctx.db.get("auctions", sale));
    expect(auction?.endTime).toBe(end);
    // Re-timed open lots get their closing-soon alert again.
    expect(
      lots
        .filter((lot) => lot._id !== bidLot)
        .every((lot) => lot.closingSoonNotifiedAt === undefined)
    ).toBe(true);
  });

  it("reverts lots settled while the sale was past due and keeps real watchers", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 3);
    const lots = await t.run((ctx) => ctx.db.query("lots").collect());
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lots[0]._id, {
        status: "unsold",
        settledAt: 5,
        currentPrice: 12345,
      });
      await ctx.db.insert("watchlist", {
        userId: "user_real",
        lotId: lots[0]._id,
      });
      await ctx.db.insert("watchlist", {
        userId: "mock-buyer-1",
        lotId: lots[0]._id,
      });
    });
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: Date.now() + MS_PER_DAY,
      endTime: Date.now() + 5 * MS_PER_DAY,
      status: "published",
      cursor: null,
    });
    const reset = await t.run((ctx) => ctx.db.get("lots", lots[0]._id));
    expect(reset).toMatchObject({ status: "assigned" });
    expect(reset?.currentPrice).toBe(reset?.startingPrice);
    expect(reset?.settledAt).toBeUndefined();
    const watch = await t.run((ctx) => ctx.db.query("watchlist").collect());
    expect(watch.map((w) => w.userId)).toEqual(["user_real"]);
  });

  it("reopens a lot under consideration whose only bids were demo bids", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 2);
    const lots = await t.run((ctx) => ctx.db.query("lots").collect());
    const target = lots[0];
    await t.run(async (ctx) => {
      await ctx.db.insert("counters", {
        name: "lots",
        total: 2,
        active: 1,
        soldCount: 0,
        salesVolume: 0,
        updatedAt: 1,
      });
      await ctx.db.insert("bids", {
        lotId: target._id,
        bidderId: "mock-buyer-1",
        amount: 60000,
        timestamp: 1,
        status: "valid",
      });
      await ctx.db.patch("lots", target._id, {
        status: "under_consideration",
        winnerId: "mock-buyer-1",
        currentPrice: 60000,
        settledAt: 5,
        considerationDeadline: Date.now() + MS_PER_DAY,
      });
    });

    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: Date.now() + MS_PER_DAY,
      endTime: Date.now() + 5 * MS_PER_DAY,
      status: "published",
      cursor: null,
    });

    const reset = await t.run((ctx) => ctx.db.get("lots", target._id));
    expect(reset?.status).toBe("assigned");
    expect(reset?.winnerId).toBeUndefined();
    expect(reset?.currentPrice).toBe(reset?.startingPrice);
    expect(reset?.considerationDeadline).toBeUndefined();
    const counter = await t.run((ctx) =>
      ctx.db
        .query("counters")
        .withIndex("by_name", (q) => q.eq("name", "lots"))
        .unique()
    );
    // Entering consideration released the slot; reopening takes it back.
    expect(counter?.active).toBe(2);
  });

  it("keeps a lot under consideration pointed at the best real bid after the reset", async () => {
    const t = createTestContext();
    const sale = await importLive(t, 1);
    const [lot] = await t.run((ctx) => ctx.db.query("lots").collect());
    const deadline = Date.now() + MS_PER_DAY;
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lot._id, { saleAssignedAt: 42 });
      await ctx.db.insert("bids", {
        lotId: lot._id,
        saleAssignedAt: 42,
        bidderId: "user_real",
        amount: 50000,
        timestamp: 1,
        status: "valid",
      });
      await ctx.db.insert("bids", {
        lotId: lot._id,
        saleAssignedAt: 42,
        bidderId: "mock-buyer-1",
        amount: 60000,
        timestamp: 2,
        status: "valid",
      });
      await ctx.db.patch("lots", lot._id, {
        status: "under_consideration",
        winnerId: "mock-buyer-1",
        currentPrice: 60000,
        settledAt: 5,
        considerationDeadline: deadline,
      });
    });

    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: Date.now() + MS_PER_DAY,
      endTime: Date.now() + 5 * MS_PER_DAY,
      status: "published",
      cursor: null,
    });

    const after = await t.run((ctx) => ctx.db.get("lots", lot._id));
    expect(after?.status).toBe("under_consideration");
    expect(after?.winnerId).toBe("user_real");
    expect(after?.currentPrice).toBe(50000);
    expect(after?.considerationDeadline).toBe(deadline);
  });

  it("shifts a closed lot's consideration deadline with its settle time", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "closed", "wbt:auction:3", 1);
    const closed = { role: "closed" as const, seedId: "wbt:auction:3" };
    await t.mutation(internal.wbtImport.upsertLots, {
      auctionId: sale,
      lots: [
        buildLotInput(
          raw({ bidwranglerItemId: 400, lotNumber: 1, lotStatus: "sold" }),
          closed,
          0,
          1,
          1,
          []
        ),
      ],
    });
    const [lot] = await t.run((ctx) => ctx.db.query("lots").collect());
    const deadline = Date.now() + MS_PER_DAY;
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lot._id, {
        status: "under_consideration",
        settledAt: 1000,
        considerationDeadline: deadline,
      });
    });
    const sold = await t.run((ctx) => ctx.db.get("auctions", sale));
    const newEnd = (sold?.endTime ?? 0) - 7 * MS_PER_DAY;

    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "closed",
      startTime: newEnd - 4 * MS_PER_DAY,
      endTime: newEnd,
      status: "closed",
      cursor: null,
    });

    const after = await t.run((ctx) => ctx.db.get("lots", lot._id));
    expect(after?.status).toBe("under_consideration");
    expect(after?.considerationDeadline).toBe(deadline - 7 * MS_PER_DAY);
    expect(after?.settledAt).toBe(1000 - 7 * MS_PER_DAY);
  });

  it("shifts closed sales without touching outcomes and chains batches", async () => {
    const t = createTestContext();
    const sale = await makeSale(t, "closed", "wbt:auction:2", 1);
    const closed = { role: "closed" as const, seedId: "wbt:auction:2" };
    const lots = Array.from({ length: 3 }, (_, i) =>
      buildLotInput(
        raw({
          bidwranglerItemId: 200 + i,
          lotNumber: i + 1,
          lotStatus: "sold",
          price: 50000,
          openingBid: 40000,
          bidCount: 2,
        }),
        closed,
        i,
        3,
        i + 1,
        []
      )
    );
    await t.mutation(internal.wbtImport.upsertLots, { auctionId: sale, lots });
    const before = await t.run((ctx) => ctx.db.query("lots").collect());
    const beforeAuction = await t.run((ctx) => ctx.db.get("auctions", sale));
    const newEnd = (beforeAuction?.endTime ?? 0) - 28 * MS_PER_DAY;
    await t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: sale,
      role: "closed",
      startTime: newEnd - 4 * MS_PER_DAY,
      endTime: newEnd,
      status: "closed",
      cursor: null,
    });
    const after = await t.run((ctx) => ctx.db.query("lots").collect());
    for (const lot of after) {
      const old = before.find((l) => l._id === lot._id);
      expect(lot.status).toBe("sold");
      expect(lot.currentPrice).toBe(50000);
      expect((lot.settledAt ?? 0) - (old?.settledAt ?? 0)).toBe(
        -28 * MS_PER_DAY
      );
    }
    const bids = await t.run((ctx) => ctx.db.query("bids").collect());
    expect(bids).toHaveLength(3);
    // Not an imported sale: ignored.
    const plain = await t.run((ctx) =>
      ctx.db.insert("auctions", {
        title: "Plain",
        startTime: 1,
        endTime: 2,
        status: "draft",
        createdBy: "x",
        createdAt: 1,
        updatedAt: 1,
      })
    );
    await expect(
      t.mutation(internal.wbtDemo.retimeBatch, {
        auctionId: plain,
        role: "live",
        startTime: 1,
        endTime: 5,
        status: "published",
        cursor: null,
      })
    ).resolves.toBeNull();
    await expect(
      t.mutation(internal.wbtDemo.seedLiveDemo, { auctionId: plain })
    ).resolves.toBe(0);
  });

  it("chains to the next batch when a sale has more than one batch of lots", async () => {
    vi.useFakeTimers();
    try {
      const t = createTestContext();
      const sale = await importLive(t, 105);
      await t.run(async (ctx) => {
        for (const lot of await ctx.db.query("lots").collect())
          await ctx.db.patch("lots", lot._id, {
            currentPrice: lot.startingPrice + 100,
          });
      });
      await t.mutation(internal.wbtDemo.retimeBatch, {
        auctionId: sale,
        role: "upcoming",
        startTime: Date.now() + MS_PER_DAY,
        endTime: Date.now() + 5 * MS_PER_DAY,
        status: "published",
        cursor: null,
      });
      // The sale moves before later batches; this is not sale-wide safety.
      const auction = await t.run((ctx) => ctx.db.get("auctions", sale));
      expect(auction?.startTime).toBeGreaterThan(Date.now());
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const lots = await t.run((ctx) => ctx.db.query("lots").collect());
      expect(
        lots
          .filter((lot) => (lot.lotNumber ?? 0) > 100)
          .every((lot) => lot.currentPrice === lot.startingPrice)
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("getMostEngagedLotAcrossSales", () => {
  it("returns the highest-scoring open lot across sales, or null", async () => {
    const t = createTestContext();
    expect(
      await t.query(api.engagement.getMostEngagedLotAcrossSales, {
        auctionIds: [],
      })
    ).toBeNull();

    const photo = await storePhoto(t);
    const saleA = await makeSale(t, "live", "wbt:auction:1");
    const saleB = await makeSale(t, "live", "wbt:auction:3");
    for (const [sale, id, number] of [
      [saleA, 1, 1],
      [saleB, 2, 1],
    ] as const) {
      await t.mutation(internal.wbtImport.upsertLots, {
        auctionId: sale,
        lots: [
          buildLotInput(
            raw({
              bidwranglerItemId: id,
              lotNumber: number,
              title: `Lot ${id.toString()}`,
            }),
            { role: "live", seedId: "wbt:auction:1" },
            0,
            1,
            number,
            [photo]
          ),
        ],
      });
    }
    const lots = await t.run((ctx) => ctx.db.query("lots").collect());
    const hidden = lots.find((l) => l.seedId === "wbt:lot:1");
    const top = lots.find((l) => l.seedId === "wbt:lot:2");
    if (!hidden || !top) throw new Error("lots missing");
    await t.run(async (ctx) => {
      await ctx.db.insert("engagementScores", {
        lotId: hidden._id,
        auctionId: saleA,
        bids: 9,
        watchers: 9,
        views: 9,
        score: 50,
        updatedAt: 1,
      });
      await ctx.db.insert("engagementScores", {
        lotId: top._id,
        auctionId: saleB,
        bids: 2,
        watchers: 2,
        views: 2,
        score: 30,
        updatedAt: 1,
      });
      // The best-scoring lot is hidden by moderation: the next one wins.
      await ctx.db.patch("lots", hidden._id, { hiddenByFlags: true });
    });
    const result = await t.query(api.engagement.getMostEngagedLotAcrossSales, {
      auctionIds: [saleA, saleB],
    });
    expect(result?.lot._id).toBe(top._id);
    expect(result?.score).toBe(30);

    await t.run((ctx) =>
      ctx.db.patch("lots", top._id, { hiddenByFlags: true })
    );
    expect(
      await t.query(api.engagement.getMostEngagedLotAcrossSales, {
        auctionIds: [saleA, saleB],
      })
    ).toBeNull();
  });
});
