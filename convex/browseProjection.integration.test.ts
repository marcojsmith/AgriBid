/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import schema from "./schema";
import { internal } from "./_generated/api";
import { reconcileBrowseProjection } from "./browseProjection";

const modules = import.meta.glob("./**/*.*s");
const NOW = 1_700_000_000_000;

describe("dormant browse projection reconciliation", () => {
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
