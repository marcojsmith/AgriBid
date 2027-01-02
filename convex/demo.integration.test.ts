/// <reference types="vite/client" />

/**
 * Integration coverage (real in-memory Convex backend) for the demo tool's
 * weekly re-time and the multi-sale featured lot.
 */

import { describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";
import { MS_PER_DAY } from "./constants";
import { insertDemoLots, makeDemoSale, storePhoto } from "./demo.testHelpers";
import { FEATURED_DEMO_BID_COUNT } from "./lib/demoTimeline";
import { bidCounterName, watcherCounterName } from "./lib/lotCounters";
import { getCounter, updateCounter } from "./admin_utils";
import { insertBid } from "./lib/bidderNumbers";

const modules = import.meta.glob("./**/*.*s");

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

describe("demo tool", () => {
  /**
   * Creates a live demo sale of `count` lots with real photos.
   * @param t - Test context
   * @param count - How many lots
   * @returns The sale id
   */
  async function createLive(t: TestContext, count: number) {
    const sale = await makeDemoSale(t, "live", "1");
    const photo = await storePhoto(t);
    await insertDemoLots(
      t,
      sale,
      Array.from({ length: count }, () => ({
        photos: [photo, photo, photo, photo],
      }))
    );
    return sale;
  }

  it.each(["valid", "voided"] as const)(
    "preserves stored bidder numbers when a %s real bid remains",
    async (status) => {
      const t = createTestContext();
      const sale = await createLive(t, 1);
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
      await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
    await t.mutation(internal.demo.retimeBatch, {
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
      const sale = await createLive(t, 1);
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
      await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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
      await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
    ).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
      2
    );
  });

  it("does not mix new stored bidder numbers with unnumbered voided history", async () => {
    const t = createTestContext();
    const sale = await createLive(t, 1);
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
      await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
    ).toBe(0);
    expect(
      await t.run((ctx) => ctx.db.query("lotBidders").collect())
    ).toHaveLength(0);
  });

  it.each(["voided real", "proxy", "overflow numbers"] as const)(
    "holds decoration for %s",
    async (reason) => {
      const t = createTestContext();
      const sale = await createLive(t, 1);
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
        await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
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
      const sale = await createLive(t, 1);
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
        await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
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
    const sale = await createLive(t, 1);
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
      await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
    ).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
      0
    );
    expect(await t.run((ctx) => ctx.db.get("lots", lot._id))).toEqual(lot);
  });

  it("does not decorate when a full voided page can hide a later real bid", async () => {
    const t = createTestContext();
    const sale = await createLive(t, 1);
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
      await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
    ).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("bids").collect())).toHaveLength(
      501
    );
  });

  it("decorates again after a demo bid is voided and retimed", async () => {
    const t = createTestContext();
    const sale = await createLive(t, 1);
    expect(
      await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
    ).toBe(1);
    await t.run(async (ctx) => {
      const bid = await ctx.db.query("bids").first();
      if (!bid) throw new Error("Missing demo bid");
      await ctx.db.patch("bids", bid._id, { status: "voided" });
    });
    await t.mutation(internal.demo.retimeBatch, {
      auctionId: sale,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    expect(
      await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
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
    const sale = await createLive(t, 3);
    const assignedAt = 1_800_000_000_000;
    await t.run(async (ctx) => {
      const lots = await ctx.db.query("lots").collect();
      for (const lot of lots) {
        if (lot.auctionId !== sale) continue;
        await ctx.db.patch("lots", lot._id, { saleAssignedAt: assignedAt });
      }
    });

    const decorated = await t.mutation(internal.demo.seedLiveDemo, {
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
    const sale = await makeDemoSale(t, "live", "1");
    const photo = await storePhoto(t);
    const four = [photo, photo, photo, photo];
    await insertDemoLots(t, sale, [
      { title: "John Deere 6130", photos: four },
      { title: "Tractor Loader - NON RUNNER", photos: four },
      { title: "Case 580 for spares", photos: four },
      { title: "Ford 5000 (two photos)", photos: [photo, photo] },
    ]);
    const decorated = await t.mutation(internal.demo.seedLiveDemo, {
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
    const sale = await createLive(t, 30);
    const assignedAt = 1_800_000_000_000;
    await t.run(async (ctx) => {
      for (const lot of await ctx.db.query("lots").collect()) {
        await ctx.db.patch("lots", lot._id, { saleAssignedAt: assignedAt });
      }
    });

    expect(
      await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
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
    const sale = await createLive(t, 30);
    const countRows = () =>
      t.run(async (ctx) => ({
        notifications: (await ctx.db.query("notifications").collect()).length,
        lotFees: (await ctx.db.query("lotFees").collect()).length,
        lotPayments: (await ctx.db.query("lotPayments").collect()).length,
      }));

    const before = await countRows();
    await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale });
    expect(await countRows()).toEqual(before);
  });

  it("repeated reset and reseed keeps one featured history with no duplicates", async () => {
    const t = createTestContext();
    const sale = await createLive(t, 30);
    const end = Date.now() + 6 * MS_PER_DAY;
    // Demo bids on 12 lots: 8 on the featured lot, then 3, 4, 2, 3, 4, 2, 3,
    // 4, 2, 3 and 4 (positions 1 to 11). Watchers are not counted here.
    const expectedBidRows = 8 + 34;

    for (let cycle = 0; cycle < 3; cycle++) {
      // The weekly reset re-times the sale, which resets every open lot
      // (scheduleRetime and retimeBatch run the same reset as the cron).
      await t.mutation(internal.demo.retimeBatch, {
        auctionId: sale,
        role: "live",
        startTime: Date.now() - 2 * MS_PER_DAY,
        endTime: end,
        status: "published",
        cursor: null,
      });
      expect(
        await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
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
    const sale = await createLive(t, 30);
    await t.run(async (ctx) => {
      for (const lot of await ctx.db.query("lots").collect())
        await ctx.db.patch("lots", lot._id, { saleAssignedAt: 42 });
    });
    const decorated = await t.mutation(internal.demo.seedLiveDemo, {
      auctionId: sale,
    });
    expect(decorated).toBe(12);
    // Running again decorates nothing new (lots already have bids).
    expect(
      await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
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

    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 3);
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
    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 2);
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

    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await createLive(t, 1);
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

    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await makeDemoSale(t, "closed", "3", 1);
    await insertDemoLots(t, sale, [{ sold: true }]);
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

    await t.mutation(internal.demo.retimeBatch, {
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
    const sale = await makeDemoSale(t, "closed", "2", 1);
    await insertDemoLots(
      t,
      sale,
      Array.from({ length: 3 }, () => ({ sold: true }))
    );
    const before = await t.run((ctx) => ctx.db.query("lots").collect());
    const beforeAuction = await t.run((ctx) => ctx.db.get("auctions", sale));
    const newEnd = (beforeAuction?.endTime ?? 0) - 28 * MS_PER_DAY;
    await t.mutation(internal.demo.retimeBatch, {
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
      expect(lot.currentPrice).toBe(100000);
      expect((lot.settledAt ?? 0) - (old?.settledAt ?? 0)).toBe(
        -28 * MS_PER_DAY
      );
    }
    const bids = await t.run((ctx) => ctx.db.query("bids").collect());
    expect(bids).toHaveLength(3);
    // Not a demo sale: ignored.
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
      t.mutation(internal.demo.retimeBatch, {
        auctionId: plain,
        role: "live",
        startTime: 1,
        endTime: 5,
        status: "published",
        cursor: null,
      })
    ).resolves.toBeNull();
    await expect(
      t.mutation(internal.demo.seedLiveDemo, { auctionId: plain })
    ).resolves.toBe(0);
  });

  it("chains to the next batch when a sale has more than one batch of lots", async () => {
    vi.useFakeTimers();
    try {
      const t = createTestContext();
      const sale = await createLive(t, 105);
      await t.run(async (ctx) => {
        for (const lot of await ctx.db.query("lots").collect())
          await ctx.db.patch("lots", lot._id, {
            currentPrice: lot.startingPrice + 100,
          });
      });
      await t.mutation(internal.demo.retimeBatch, {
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
    const saleA = await makeDemoSale(t, "live", "1");
    const saleB = await makeDemoSale(t, "live", "3");
    const [hiddenId] = await insertDemoLots(t, saleA, [{ photos: [photo] }]);
    const [topId] = await insertDemoLots(t, saleB, [{ photos: [photo] }]);
    const hidden = await t.run((ctx) => ctx.db.get("lots", hiddenId));
    const top = await t.run((ctx) => ctx.db.get("lots", topId));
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

describe("demo tool: demo sellers", () => {
  it.each(["mock-seller", "wbt-seller"])(
    "re-dates the lots of %s and leaves the seller alone",
    async (sellerId) => {
      vi.useFakeTimers();
      try {
        const t = createTestContext();
        await t.run((ctx) =>
          ctx.db.insert("profiles", {
            userId: sellerId,
            role: "seller",
            isVerified: true,
            slug: `${sellerId}-page`,
            createdAt: 1,
            updatedAt: 1,
          })
        );
        const photo = await storePhoto(t);
        const live = await makeDemoSale(t, "live", "live");
        const closed = await makeDemoSale(t, "closed", "closed", 1);
        const [liveId] = await insertDemoLots(t, live, [
          { sellerId, photos: [photo, photo, photo, photo] },
        ]);
        const [soldId] = await insertDemoLots(t, closed, [
          { sellerId, sold: true },
        ]);
        await t.run((ctx) =>
          ctx.db.patch("auctions", closed, { startTime: 1, endTime: 2 })
        );
        await t.mutation(internal.seed.weeklyReset, {});
        await t.finishAllScheduledFunctions(vi.runAllTimers);

        const state = await t.run(async (ctx) => ({
          live: await ctx.db.get("lots", liveId),
          sold: await ctx.db.get("lots", soldId),
          closed: await ctx.db.get("auctions", closed),
          bids: await ctx.db
            .query("bids")
            .withIndex("by_lot", (q) => q.eq("lotId", liveId))
            .collect(),
        }));
        expect(state.closed?.endTime).toBeGreaterThan(2);
        expect(state.bids.length).toBeGreaterThan(0);
        expect(state.live?.sellerId).toBe(sellerId);
        expect(state.sold?.sellerId).toBe(sellerId);
        // The reference seed may fill in a sample seller; its page stays.
        const profile = await t.run((ctx) =>
          ctx.db
            .query("profiles")
            .withIndex("by_userId", (q) => q.eq("userId", sellerId))
            .unique()
        );
        expect(profile?.slug).toBe(`${sellerId}-page`);
      } finally {
        vi.useRealTimers();
      }
    }
  );
});

describe("demo tool: sales without the demo mark", () => {
  /**
   * Creates a sale that is not demo data, with a lot and demo-looking rows.
   * @param t - Test context
   * @param options - What the sale carries
   * @param options.seedId - A stored seed id, if any
   * @param options.realBid - Add a real person's bid
   * @returns The sale and lot ids
   */
  async function createPlainSale(
    t: TestContext,
    { seedId, realBid }: { seedId?: string; realBid: boolean }
  ) {
    const sale = await makeDemoSale(t, "live", "plain");
    const [lotId] = await insertDemoLots(t, sale, [{}]);
    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", sale, {
        seedId,
        demoRole: undefined,
        demoOrder: undefined,
      });
      for (const bidderId of realBid
        ? ["mock-buyer-1", "user_real"]
        : ["mock-buyer-1"]) {
        await insertBid(ctx, {
          lotId,
          bidderId,
          amount: 120000,
          timestamp: 1,
          status: "valid",
        });
      }
      await ctx.db.insert("watchlist", { lotId, userId: "mock-buyer-1" });
    });
    return { sale, lotId };
  }

  const snapshot = (t: TestContext) =>
    t.run(async (ctx) => ({
      sales: await ctx.db.query("auctions").collect(),
      lots: await ctx.db.query("lots").collect(),
      bids: await ctx.db.query("bids").collect(),
      watches: await ctx.db.query("watchlist").collect(),
      numbers: await ctx.db.query("lotBidders").collect(),
    }));

  it.each([
    { name: "a real sale with a real bid", seedId: undefined, realBid: true },
    { name: "a real sale with demo bids", seedId: undefined, realBid: false },
    { name: "a seeded sale with a real bid", seedId: "wbt:x", realBid: true },
    { name: "a seeded sale without bids", seedId: "wbt:x", realBid: false },
  ])("never changes $name", async ({ seedId, realBid }) => {
    vi.useFakeTimers();
    try {
      const t = createTestContext();
      const { sale } = await createPlainSale(t, { seedId, realBid });
      const before = await snapshot(t);

      await t.mutation(internal.seed.weeklyReset, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      for (const role of ["live", "upcoming", "closed"] as const) {
        await t.mutation(internal.demo.retimeBatch, {
          auctionId: sale,
          role,
          startTime: 1,
          endTime: 5,
          status: "published",
          cursor: null,
        });
      }
      expect(
        await t.mutation(internal.demo.seedLiveDemo, { auctionId: sale })
      ).toBe(0);

      expect(await snapshot(t)).toEqual(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it("re-dates a demo sale from the weekly reset", async () => {
    vi.useFakeTimers();
    try {
      const t = createTestContext();
      const sale = await makeDemoSale(t, "upcoming", "due");
      await t.run((ctx) =>
        ctx.db.patch("auctions", sale, { startTime: 1, endTime: 2 })
      );

      await t.mutation(internal.seed.weeklyReset, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      const after = await t.run((ctx) => ctx.db.get("auctions", sale));
      expect(after?.endTime).toBeGreaterThan(Date.now());
      expect(after?.status).toBe("published");
    } finally {
      vi.useRealTimers();
    }
  });
});
