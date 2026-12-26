/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

import { internal } from "./_generated/api";
import { createTestContext } from "./auctions/settlement.helpers";
import { MAX_LOTS_PER_CALL } from "./wbtImport";
import type { Id } from "./_generated/dataModel";

async function fixture() {
  const t = createTestContext(true);
  await t.mutation(internal.wbtImport.ensureSeller, {});
  const saleId = await t.mutation(internal.wbtImport.upsertSale, {
    seedId: "wbt:sale:projection",
    role: "live",
    closedOrder: 0,
    title: "Sale",
    description: "Sale",
  });
  const lots = Array.from({ length: MAX_LOTS_PER_CALL }, (_, i) => ({
    seedId: `wbt:lot:projection-${String(i)}`,
    title: "Updated",
    make: "M",
    model: "X",
    year: 2020,
    operatingHours: 1,
    location: "Pretoria",
    category: "Tractor",
    description: "x".repeat(5000),
    lotNumber: i + 1,
    photos: [] as string[],
    status: "sold" as const,
    startingPrice: 1000,
    currentPrice: 1200,
    reservePrice: 0,
    minIncrement: 100,
    hasWinningBid: true,
    bidCount: 3,
    index: i,
    total: MAX_LOTS_PER_CALL,
  }));
  const ids: Id<"lots">[] = [];
  for (const [i, input] of lots.entries()) {
    const id = await t.run(async (ctx) => {
      const photos = await Promise.all(
        Array.from({ length: 10 }, () => ctx.storage.store(new Blob(["photo"])))
      );
      const lotId = await ctx.db.insert("lots", {
        seedId: input.seedId,
        title: "Original",
        make: input.make,
        model: input.model,
        year: input.year,
        operatingHours: input.operatingHours,
        location: input.location,
        reservePrice: 0,
        startingPrice: 1000,
        currentPrice: 1000,
        minIncrement: 100,
        status: "assigned",
        auctionId: saleId,
        sellerId: "wbt-seller",
        images: { front: photos[0], additional: photos.slice(1) },
        createdAt: 1,
      });
      const photoSizes: Record<
        string,
        { thumb: Id<"_storage">; small: Id<"_storage">; large: Id<"_storage"> }
      > = {};
      for (const photo of photos) {
        const thumb = await ctx.storage.store(new Blob(["thumb"]));
        const small = await ctx.storage.store(new Blob(["small"]));
        const large = await ctx.storage.store(new Blob(["large"]));
        photoSizes[photo] = { thumb, small, large };
        for (const storageId of [thumb, small, large]) {
          await ctx.db.insert("uploads", {
            storageId,
            userId: "wbt-seller",
            kind: "lot_photo",
            lotId,
            createdAt: 1,
          });
        }
      }
      await ctx.db.patch("lots", lotId, { photoSizes });
      for (const bidderId of [
        "mock-buyer-1",
        "mock-buyer-2",
        ...(i % 2 === 0 ? ["real-buyer"] : []),
      ]) {
        await ctx.db.insert("bids", {
          lotId,
          bidderId,
          amount: 1100,
          timestamp: 1,
          status: "valid",
        });
      }
      for (let n = 0; n < 2; n++)
        await ctx.db.insert("browseProjection", {
          lotId,
          saleId,
          startsAt: 1,
          closesAt: 2,
        });
      return lotId;
    });
    ids.push(id);
    input.photos = [
      await t.run((ctx) => ctx.storage.store(new Blob(["replacement"]))),
    ];
  }
  return { t, saleId, lots, ids };
}

describe("import lot projection", () => {
  it("measures a populated full batch below simulated transaction headroom", async () => {
    const f = await fixture();
    const metrics = await f.t.run(async (ctx) => {
      await ctx.runMutation(internal.wbtImport.upsertLots, {
        auctionId: f.saleId,
        lots: f.lots,
      });
      return ctx.meta.getTransactionMetrics();
    });
    for (const metric of Object.values(metrics))
      expect(metric.used).toBeLessThan((metric.used + metric.remaining) * 0.75);
    const state = await f.t.run(async (ctx) => ({
      sale: await ctx.db.get("auctions", f.saleId),
      lots: await Promise.all(f.ids.map((id) => ctx.db.get("lots", id))),
      bids: await ctx.db.query("bids").collect(),
      rows: await ctx.db.query("browseProjection").collect(),
      uploads: await ctx.db.query("uploads").collect(),
    }));
    expect(state.uploads).toHaveLength(0);
    for (const [i, id] of f.ids.entries()) {
      const bids = state.bids.filter((bid) => bid.lotId === id);
      const rows = state.rows.filter((row) => row.lotId === id);
      if (i % 2 === 0) {
        expect(state.lots[i]?.status).toBe("assigned");
        expect(bids.map((bid) => bid.bidderId)).toEqual(
          expect.arrayContaining(["real-buyer", "mock-buyer-1", "mock-buyer-2"])
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          saleId: f.saleId,
          startsAt: state.sale?.startTime,
          closesAt: state.sale?.endTime,
        });
      } else {
        expect(state.lots[i]?.status).toBe("sold");
        expect(bids).toHaveLength(1);
        expect(rows).toHaveLength(0);
      }
    }
  });
  it("rolls back earlier lot and projection writes when a later input fails", async () => {
    const f = await fixture();
    const before = await f.t.run((ctx) =>
      ctx.db.query("browseProjection").collect()
    );
    await expect(
      f.t.mutation(internal.wbtImport.upsertLots, {
        auctionId: f.saleId,
        lots: [f.lots[0], { ...f.lots[1], category: "invalid" }],
      })
    ).rejects.toThrow(/Unknown category/);
    expect(
      await f.t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toEqual(before);
    expect((await f.t.run((ctx) => ctx.db.get("lots", f.ids[0])))?.title).toBe(
      "Original"
    );
  });
  it("projects new assigned lots and preserves duplicate overflow", async () => {
    const f = await fixture();
    await f.t.run((ctx) =>
      ctx.db.insert("browseProjection", {
        lotId: f.ids[0],
        saleId: f.saleId,
        startsAt: 1,
        closesAt: 2,
      })
    );
    const newLot = {
      ...f.lots[0],
      seedId: "wbt:lot:new",
      status: "assigned" as const,
      photos: [],
    };
    await f.t.mutation(internal.wbtImport.upsertLots, {
      auctionId: f.saleId,
      lots: [f.lots[0], newLot],
    });
    const state = await f.t.run(async (ctx) => ({
      lots: await ctx.db.query("lots").collect(),
      rows: await ctx.db.query("browseProjection").collect(),
    }));
    expect(state.rows.filter((row) => row.lotId === f.ids[0])).toHaveLength(3);
    const created = state.lots.find((lot) => lot.seedId === newLot.seedId);
    expect(created).toBeDefined();
    expect(state.rows.filter((row) => row.lotId === created?._id)).toHaveLength(
      1
    );
  });
  it("removes stale rows for a hidden lot and rejects non-import sales", async () => {
    const f = await fixture();
    await f.t.run((ctx) =>
      ctx.db.patch("lots", f.ids[0], { hiddenByFlags: true })
    );
    await f.t.mutation(internal.wbtImport.upsertLots, {
      auctionId: f.saleId,
      lots: [f.lots[0]],
    });
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("browseProjection")
          .withIndex("by_lotId", (q) => q.eq("lotId", f.ids[0]))
          .collect()
      )
    ).toHaveLength(0);
    await f.t.run((ctx) =>
      ctx.db.patch("auctions", f.saleId, { seedId: undefined })
    );
    await expect(
      f.t.mutation(internal.wbtImport.upsertLots, {
        auctionId: f.saleId,
        lots: [f.lots[1]],
      })
    ).rejects.toThrow(/Not an imported sale/);
  });
});
