/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

import { api, internal } from "./_generated/api";
import { reconcileBrowseProjection } from "./browseProjection";
import {
  ADMIN,
  HOUR,
  createLots,
  createSale,
  createTestContext,
} from "./auctions/settlement.helpers";

async function fixture(count: number) {
  const t = createTestContext(true);
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: ADMIN,
      role: "admin",
      isVerified: true,
      createdAt: 1,
      updatedAt: 1,
    });
  });
  const saleId = await createSale(t, HOUR);
  const ids = await createLots(t, saleId, count);
  const sale = await t.run((ctx) => ctx.db.get("auctions", saleId));
  if (!sale) throw new Error("missing sale");
  await t.run(async (ctx) => {
    for (const lotId of ids) {
      await ctx.db.insert("browseProjection", {
        lotId,
        saleId,
        startsAt: 1,
        closesAt: 2,
      });
    }
  });
  return { t, saleId, ids, sale, admin: t.withIdentity({ subject: ADMIN }) };
}

describe("sale date projection", () => {
  it("updates opening and staggered closing times and removes hidden rows", async () => {
    const f = await fixture(2);
    const startTime = Date.now() + HOUR;
    await f.t.run(async (ctx) => {
      await ctx.db.patch("auctions", f.saleId, { startTime });
      await ctx.db.patch("lots", f.ids[0], { lotNumber: 2 });
      await ctx.db.patch("lots", f.ids[1], { hiddenByFlags: true });
    });
    const nextStart = startTime + 1000;
    await f.admin.mutation(api.auctions.mutations.adminCrud.updateAuction, {
      auctionId: f.saleId,
      startTime: nextStart,
      endTime: f.sale.endTime + HOUR,
      lotCloseGapSeconds: 30,
    });
    const rows = await f.t.run((ctx) =>
      ctx.db.query("browseProjection").collect()
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      lotId: f.ids[0],
      startsAt: nextStart,
      closesAt: f.sale.endTime + HOUR + 30_000,
    });
  });
  it("rejects unauthorized changes before touching projections", async () => {
    const f = await fixture(1);
    await expect(
      f.t
        .withIdentity({ subject: "other" })
        .mutation(api.auctions.mutations.adminCrud.updateAuction, {
          auctionId: f.saleId,
          endTime: f.sale.endTime + HOUR,
        })
    ).rejects.toThrow();
    expect(
      (await f.t.run((ctx) => ctx.db.query("browseProjection").first()))
        ?.closesAt
    ).toBe(2);
  });
  it("updates 100 populated projections after the sale and extension writes within headroom", async () => {
    const f = await fixture(100);
    await f.t.run(async (ctx) => {
      for (const lotId of f.ids) {
        await ctx.db.patch("lots", lotId, {
          extendedEndTime: f.sale.endTime + 1000,
          closingSoonNotifiedAt: 1,
          closingSoonCursor: 1,
        });
        await ctx.db.insert("browseProjection", {
          lotId,
          saleId: f.saleId,
          startsAt: 1,
          closesAt: 2,
        });
      }
    });
    const endTime = f.sale.endTime + HOUR;
    const metrics = await f.admin.run(async (ctx) => {
      await ctx.runMutation(api.auctions.mutations.adminCrud.updateAuction, {
        auctionId: f.saleId,
        endTime,
      });
      return ctx.meta.getTransactionMetrics();
    });
    for (const metric of Object.values(metrics))
      expect(metric.used).toBeLessThan((metric.used + metric.remaining) * 0.75);
    const rows = await f.t.run((ctx) =>
      ctx.db.query("browseProjection").collect()
    );
    expect(rows).toHaveLength(100);
    expect(
      rows.every(
        (row) => row.startsAt === f.sale.startTime && row.closesAt === endTime
      )
    ).toBe(true);
    expect(
      (await f.t.run((ctx) => ctx.db.get("lots", f.ids[0])))?.extendedEndTime
    ).toBeUndefined();
  });
  it("rolls back both writes and leaves overflow untouched on retry", async () => {
    const f = await fixture(1);
    await f.t.run(async (ctx) => {
      for (let i = 0; i < 2; i++)
        await ctx.db.insert("browseProjection", {
          lotId: f.ids[0],
          saleId: f.saleId,
          startsAt: 1,
          closesAt: 2,
        });
    });
    const args = { auctionId: f.saleId, endTime: f.sale.endTime + HOUR };
    await expect(
      f.admin.run(async (ctx) => {
        await ctx.runMutation(
          api.auctions.mutations.adminCrud.updateAuction,
          args
        );
        throw new Error("abort");
      })
    ).rejects.toThrow("abort");
    expect(
      (await f.t.run((ctx) => ctx.db.get("auctions", f.saleId)))?.endTime
    ).toBe(f.sale.endTime);
    await f.admin.mutation(
      api.auctions.mutations.adminCrud.updateAuction,
      args
    );
    await f.admin.mutation(
      api.auctions.mutations.adminCrud.updateAuction,
      args
    );
    expect(
      (await f.t.run((ctx) => ctx.db.query("browseProjection").collect())).map(
        (row) => row.closesAt
      )
    ).toEqual([2, 2, 2]);
  });
  it("rolls back a projection update and refuses to cut into an extension", async () => {
    const f = await fixture(1);
    const extendedEndTime = f.sale.endTime + HOUR;
    await f.t.run((ctx) => ctx.db.patch("lots", f.ids[0], { extendedEndTime }));
    await expect(
      f.admin.mutation(api.auctions.mutations.adminCrud.updateAuction, {
        auctionId: f.saleId,
        endTime: f.sale.endTime + 1000,
      })
    ).rejects.toThrow(/extended closing time/);
    await expect(
      f.admin.run(async (ctx) => {
        await ctx.runMutation(api.auctions.mutations.adminCrud.updateAuction, {
          auctionId: f.saleId,
          endTime: extendedEndTime + HOUR,
        });
        throw new Error("abort");
      })
    ).rejects.toThrow("abort");
    expect(
      (await f.t.run((ctx) => ctx.db.get("lots", f.ids[0])))?.extendedEndTime
    ).toBe(extendedEndTime);
    expect(
      (await f.t.run((ctx) => ctx.db.query("browseProjection").first()))
        ?.closesAt
    ).toBe(2);
    expect(
      (await f.t.run((ctx) => ctx.db.get("auctions", f.saleId)))?.endTime
    ).toBe(f.sale.endTime);
  });
  it("keeps an extension written alongside a date edit consistent with its projection", async () => {
    const f = await fixture(1);
    const endTime = f.sale.endTime + HOUR;
    await Promise.all([
      f.admin.mutation(api.auctions.mutations.adminCrud.updateAuction, {
        auctionId: f.saleId,
        endTime,
      }),
      f.t.run(async (ctx) => {
        const sale = await ctx.db.get("auctions", f.saleId);
        if (!sale) throw new Error("missing sale");
        await ctx.db.patch("lots", f.ids[0], {
          extendedEndTime: sale.endTime + 1000,
        });
        await reconcileBrowseProjection(ctx, f.ids[0]);
      }),
    ]);
    const lot = await f.t.run((ctx) => ctx.db.get("lots", f.ids[0]));
    const projection = await f.t.run((ctx) =>
      ctx.db.query("browseProjection").first()
    );
    expect(projection?.closesAt).toBe(lot?.extendedEndTime ?? endTime);
  });
  it("retains the existing refusal for imported sales over 100 lots", async () => {
    const f = await fixture(0);
    await f.t.mutation(internal.wbtImport.ensureSeller, {});
    const saleId = await f.t.mutation(internal.wbtImport.upsertSale, {
      seedId: "wbt:auction:large",
      role: "live",
      closedOrder: 0,
      title: "Imported sale",
      description: "",
    });
    for (let offset = 0; offset < 101; offset += 10) {
      const lots = Array.from(
        { length: Math.min(10, 101 - offset) },
        (_, i) => ({
          seedId: `wbt:lot:${String(offset + i)}`,
          title: "Imported lot",
          make: "Make",
          model: "Model",
          year: 2020,
          operatingHours: 1,
          location: "Karoo",
          category: "Tractor",
          lotNumber: offset + i + 1,
          photos: [],
          status: "assigned" as const,
          startingPrice: 1000,
          currentPrice: 1000,
          reservePrice: 0,
          minIncrement: 100,
          hasWinningBid: false,
          bidCount: 0,
          index: offset + i,
          total: 101,
        })
      );
      await f.t.mutation(internal.wbtImport.upsertLots, {
        auctionId: saleId,
        lots,
      });
    }
    const sale = await f.t.run((ctx) => ctx.db.get("auctions", saleId));
    if (!sale) throw new Error("missing imported sale");
    await expect(
      f.admin.mutation(api.auctions.mutations.adminCrud.updateAuction, {
        auctionId: saleId,
        endTime: sale.endTime + HOUR,
      })
    ).rejects.toThrow(/too many assigned lots/);
    expect(
      (await f.t.run((ctx) => ctx.db.get("auctions", saleId)))?.endTime
    ).toBe(sale.endTime);
  });
  it("reconciles against the latest sale when a reconciliation overlaps an edit", async () => {
    const f = await fixture(1);
    const endTime = f.sale.endTime + HOUR;
    await Promise.all([
      f.admin.mutation(api.auctions.mutations.adminCrud.updateAuction, {
        auctionId: f.saleId,
        endTime,
      }),
      f.t.mutation(internal.browseProjection.reconcileLot, { lotId: f.ids[0] }),
    ]);
    expect(
      (await f.t.run((ctx) => ctx.db.query("browseProjection").first()))
        ?.closesAt
    ).toBe(endTime);
  });
});
