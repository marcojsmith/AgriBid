/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import schema from "./schema";
import { internal } from "./_generated/api";
import { reconcileBrowseProjection } from "./browseProjection";

const modules = import.meta.glob("./**/*.*s");
const NOW = 1_700_000_000_000;

describe("dormant browse projection reconciliation", () => {
  it("repairs pathological duplicates in bounded batches without touching other lots", async () => {
    const t = convexTest({ schema, modules, transactionLimits: true });
    const { lotId, otherLotId, saleId } = await t.run(async (ctx) => {
      const saleId = await ctx.db.insert("auctions", {
        title: "Sale",
        status: "published",
        startTime: NOW - 1,
        endTime: NOW + 1,
        createdBy: "admin",
        createdAt: NOW,
        updatedAt: NOW,
      });
      const addLot = () =>
        ctx.db.insert("lots", {
          title: "Lot",
          make: "M",
          model: "M",
          year: 2020,
          operatingHours: 1,
          location: "L",
          startingPrice: 1,
          reservePrice: 0,
          currentPrice: 1,
          minIncrement: 1,
          sellerId: "seller",
          images: { additional: [] },
          status: "assigned",
          auctionId: saleId,
        });
      const lotId = await addLot();
      const otherLotId = await addLot();
      for (let i = 0; i < 70; i++)
        await ctx.db.insert("browseProjection", {
          lotId,
          saleId,
          startsAt: 0,
          closesAt: 0,
        });
      await ctx.db.insert("browseProjection", {
        lotId: otherLotId,
        saleId,
        startsAt: 9,
        closesAt: 10,
      });
      return { lotId, otherLotId, saleId };
    });
    expect(
      await t.mutation(internal.browseProjection.reconcileLot, { lotId })
    ).toBe(false);
    const lotPage = await t.mutation(internal.browseProjection.reconcilePage, {
      phase: "lots",
      cursor: null,
    });
    expect(lotPage).toMatchObject({ overflow: 1, processed: 2 });
    const projectionPage = await t.mutation(
      internal.browseProjection.reconcilePage,
      { phase: "projection", cursor: null, pageSize: 10 }
    );
    expect(projectionPage).toMatchObject({ overflow: 10, updated: 0 });
    const scan = await t.query(internal.browseProjection.findDuplicates, {
      cursor: null,
      pageSize: 10,
    });
    expect(scan.lotIds).toEqual([lotId]);
    expect(scan.isDone).toBe(false);
    await expect(
      t.query(internal.browseProjection.findDuplicates, {
        cursor: null,
        pageSize: 101,
      })
    ).rejects.toThrow("page size");
    for (const [deleted, hasMore] of [
      [32, true],
      [32, true],
      [5, false],
    ] as const) {
      const result = await t.mutation(
        internal.browseProjection.repairDuplicates,
        { lotId }
      );
      expect(result).toEqual({ deleted, hasMore });
    }
    const rows = await t.run((ctx) =>
      ctx.db.query("browseProjection").collect()
    );
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.lotId === lotId)).toMatchObject({
      saleId,
      startsAt: NOW - 1,
      closesAt: NOW + 1,
    });
    expect(rows.find((row) => row.lotId === otherLotId)).toMatchObject({
      saleId,
      startsAt: NOW - 1,
      closesAt: NOW + 1,
    });
    expect(
      await t.mutation(internal.browseProjection.repairDuplicates, { lotId })
    ).toEqual({ deleted: 0, hasMore: false });
    expect(
      (
        await t.query(internal.browseProjection.findDuplicates, {
          cursor: null,
        })
      ).lotIds
    ).toEqual([]);
  });

  it("derives closes, repairs edits and removes withheld or missing lots", async () => {
    const t = convexTest(schema, modules);
    for (const pageSize of [0, 101, 1.5]) {
      await expect(
        t.mutation(internal.browseProjection.reconcilePage, {
          phase: "lots",
          cursor: null,
          pageSize,
        })
      ).rejects.toThrow("page size");
    }
    const { saleId, lotId } = await t.run(async (ctx) => {
      const insertedSale = await ctx.db.insert("auctions", {
        title: "Sale",
        status: "published",
        startTime: NOW - 1000,
        endTime: NOW + 1000,
        lotCloseGapSeconds: 10,
        createdBy: "admin",
        createdAt: NOW,
        updatedAt: NOW,
      });
      const insertedLot = await ctx.db.insert("lots", {
        title: "Lot",
        make: "Case",
        model: "M",
        year: 2020,
        operatingHours: 100,
        location: "Test",
        startingPrice: 500,
        reservePrice: 0,
        currentPrice: 500,
        minIncrement: 10,
        sellerId: "seller",
        images: { additional: [] },
        status: "assigned",
        auctionId: insertedSale,
        lotNumber: 2,
      });
      return { saleId: insertedSale, lotId: insertedLot };
    });

    const sync = () => t.run((ctx) => reconcileBrowseProjection(ctx, lotId));
    const rows = () =>
      t.run((ctx) => ctx.db.query("browseProjection").collect());
    await sync();
    expect(await rows()).toMatchObject([
      { lotId, saleId, startsAt: NOW - 1000, closesAt: NOW + 11000 },
    ]);
    await sync();
    expect(await rows()).toHaveLength(1);

    await t.run(async (ctx) => {
      await ctx.db.insert("browseProjection", {
        lotId,
        saleId,
        startsAt: 0,
        closesAt: 0,
      });
    });
    await expect(
      t.run(async (ctx) => {
        await reconcileBrowseProjection(ctx, lotId);
        throw new Error("abort transaction");
      })
    ).rejects.toThrow("abort transaction");
    expect(await rows()).toHaveLength(2);
    await Promise.all([
      t.mutation(internal.browseProjection.reconcileLot, { lotId }),
      t.mutation(internal.browseProjection.reconcileLot, { lotId }),
    ]);
    expect(await rows()).toMatchObject([
      { lotId, saleId, startsAt: NOW - 1000, closesAt: NOW + 11000 },
    ]);

    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { extendedEndTime: NOW + 20000 });
      await ctx.db.patch("auctions", saleId, { startTime: NOW - 2000 });
    });
    await sync();
    expect(await rows()).toMatchObject([
      { startsAt: NOW - 2000, closesAt: NOW + 20000 },
    ]);

    // A legacy lot with no number follows the sale; an extension can already
    // be in the past and remains represented independently of settlement.
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, {
        lotNumber: undefined,
        extendedEndTime: NOW - 1,
      })
    );
    await sync();
    expect(await rows()).toMatchObject([{ closesAt: NOW - 1 }]);
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { extendedEndTime: undefined })
    );
    await sync();
    expect(await rows()).toMatchObject([{ closesAt: NOW + 1000 }]);

    const otherSale = await t.run((ctx) =>
      ctx.db.insert("auctions", {
        title: "Other",
        status: "published",
        startTime: NOW - 2000,
        endTime: NOW + 1000,
        createdBy: "admin",
        createdAt: NOW,
        updatedAt: NOW,
      })
    );
    await t.run((ctx) => ctx.db.patch("lots", lotId, { auctionId: otherSale }));
    await sync();
    expect(await rows()).toMatchObject([
      { saleId: otherSale, closesAt: NOW + 1000 },
    ]);
    for (const status of [
      "draft",
      "sold",
      "unsold",
      "under_consideration",
    ] as const) {
      await t.run((ctx) => ctx.db.patch("lots", lotId, { status }));
      await sync();
      expect(await rows()).toHaveLength(0);
      await t.run((ctx) => ctx.db.patch("lots", lotId, { status: "assigned" }));
      await sync();
      expect(await rows()).toHaveLength(1);
    }

    await t.run((ctx) => ctx.db.patch("lots", lotId, { hiddenByFlags: true }));
    await sync();
    expect(await rows()).toHaveLength(0);
    await t.run((ctx) => ctx.db.patch("lots", lotId, { hiddenByFlags: false }));
    await sync();
    await t.run((ctx) => ctx.db.delete("lots", lotId));
    await sync();
    expect(await rows()).toHaveLength(0);
  });

  it("scans bounded pages and removes orphaned, withdrawn and draft-sale rows", async () => {
    const t = convexTest(schema, modules);
    const { saleId, lotIds } = await t.run(async (ctx) => {
      const insertedSale = await ctx.db.insert("auctions", {
        title: "Sale",
        status: "published",
        startTime: NOW - 1000,
        endTime: NOW + 1000,
        createdBy: "admin",
        createdAt: NOW,
        updatedAt: NOW,
      });
      const insertedLots = [];
      for (let i = 0; i < 105; i++) {
        insertedLots.push(
          await ctx.db.insert("lots", {
            title: `Lot ${String(i)}`,
            make: "Case",
            model: "M",
            year: 2020,
            operatingHours: 100,
            location: "Test",
            startingPrice: 500,
            reservePrice: 0,
            currentPrice: 500,
            minIncrement: 10,
            sellerId: "seller",
            images: { additional: [] },
            status: "assigned",
            auctionId: insertedSale,
          })
        );
      }
      return { saleId: insertedSale, lotIds: insertedLots };
    });
    const first = await t.mutation(internal.browseProjection.reconcilePage, {
      phase: "lots",
      cursor: null,
      pageSize: 3,
    });
    expect(first).toMatchObject({ processed: 3, updated: 3, isDone: false });
    const restart = await t.mutation(internal.browseProjection.reconcilePage, {
      phase: "lots",
      cursor: null,
    });
    expect(restart).toMatchObject({
      processed: 100,
      updated: 97,
      isDone: false,
    });
    const second = await t.mutation(internal.browseProjection.reconcilePage, {
      phase: "lots",
      cursor: restart.continueCursor,
    });
    expect(second).toMatchObject({ processed: 5, updated: 5, isDone: true });
    expect(
      await t.mutation(internal.browseProjection.reconcileLot, {
        lotId: lotIds[0],
      })
    ).toBe(false);
    await t.run(async (ctx) => {
      await ctx.db.delete("lots", lotIds[0]);
      await ctx.db.patch("lots", lotIds[1], { status: "draft" });
      await ctx.db.patch("auctions", saleId, { status: "draft" });
    });
    const sweep = await t.mutation(internal.browseProjection.reconcilePage, {
      phase: "projection",
      cursor: null,
    });
    expect(sweep).toMatchObject({
      processed: 100,
      updated: 100,
      isDone: false,
    });
    const tail = await t.mutation(internal.browseProjection.reconcilePage, {
      phase: "projection",
      cursor: sweep.continueCursor,
    });
    expect(tail).toMatchObject({ processed: 5, updated: 5, isDone: true });
    expect(
      await t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toHaveLength(0);
  });
});
