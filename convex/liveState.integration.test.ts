/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import schema from "./schema";
import { getCompactLiveState } from "./auctions/queries/lotPage";

const modules = import.meta.glob("./**/*.*s");

describe("internal compact live state", () => {
  it("is registered as internal", () => {
    expect(getCompactLiveState.isInternal).toBe(true);
    expect("isPublic" in getCompactLiveState).toBe(false);
  });
  it("tracks public state, rejects stale sale and withheld lots, and stays compact", async () => {
    const t = convexTest(schema, modules);
    const { lotId, saleId, otherId } = await t.run(async (ctx) => {
      const sale = {
        title: "Sale",
        status: "published" as const,
        startTime: 1,
        endTime: 9000,
        createdBy: "admin",
        createdAt: 1,
        updatedAt: 1,
      };
      const saleId = await ctx.db.insert("auctions", sale);
      const otherId = await ctx.db.insert("auctions", sale);
      const lotId = await ctx.db.insert("lots", {
        title: "Lot",
        description: "detail ".repeat(500),
        make: "Ford",
        model: "A",
        year: 2020,
        operatingHours: 1,
        location: "x",
        reservePrice: 200,
        startingPrice: 100,
        currentPrice: 100,
        minIncrement: 10,
        sellerId: "seller",
        status: "assigned",
        auctionId: saleId,
        images: [],
      });
      return { lotId, saleId, otherId };
    });
    const read = () =>
      t.query(internal.auctions.queries.lotPage.getCompactLiveState, {
        lotId,
        auctionId: saleId,
      });
    const live = await read();
    expect(live).toMatchObject({
      auctionId: saleId,
      currentPrice: 100,
      status: "assigned",
      closesAt: 9000,
    });
    expect(JSON.stringify(live)).not.toContain("reservePrice");
    const detail = await t.query(api.auctions.getLotById, { lotId });
    console.info(
      "Fixture JSON bytes (compact/detail):",
      new TextEncoder().encode(JSON.stringify(live)).length,
      new TextEncoder().encode(JSON.stringify(detail)).length
    );
    expect(JSON.stringify(live).length).toBeLessThan(
      JSON.stringify(detail).length
    );
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { currentPrice: 150, extendedEndTime: 12000 })
    );
    expect(await read()).toMatchObject({ currentPrice: 150, closesAt: 12000 });
    await t.run((ctx) => ctx.db.patch("lots", lotId, { hiddenByFlags: true }));
    expect(await read()).toBeNull();
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { hiddenByFlags: false, auctionId: otherId })
    );
    expect(await read()).toBeNull();
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { auctionId: saleId, status: "sold" })
    );
    expect(await read()).toMatchObject({ status: "sold" });
    await t.run((ctx) =>
      ctx.db.patch("auctions", saleId, { status: "closed" })
    );
    expect(await read()).toMatchObject({
      saleStatus: "closed",
      status: "sold",
    });
    await t.run((ctx) => ctx.db.patch("auctions", saleId, { status: "draft" }));
    expect(await read()).toBeNull();
  });
});
