/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import schema from "./schema";
import { getCompactLiveState } from "./auctions/queries/lotPage";

const modules = import.meta.glob("./**/*.*s");

describe("internal compact live state", () => {
  afterEach(() => vi.useRealTimers());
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
      const createdSale = await ctx.db.insert("auctions", sale);
      const otherSale = await ctx.db.insert("auctions", sale);
      const createdLot = await ctx.db.insert("lots", {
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
        auctionId: createdSale,
        images: [],
      });
      return { lotId: createdLot, saleId: createdSale, otherId: otherSale };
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
    expect(JSON.stringify(live).length).toBeLessThan(
      JSON.stringify(detail).length
    );
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { currentPrice: 150, extendedEndTime: 12000 })
    );
    expect(await read()).toMatchObject({ currentPrice: 150, closesAt: 12000 });
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { status: "under_consideration" })
    );
    expect(await read()).toMatchObject({ status: "under_consideration" });
    for (const status of [
      "draft",
      "approved",
      "pending_review",
      "rejected",
    ] as const) {
      await t.run((ctx) => ctx.db.patch("lots", lotId, { status }));
      expect(await read()).toBeNull();
    }
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { status: "unsold", auctionId: undefined })
    );
    expect(await read()).toBeNull();
    expect(await t.query(api.auctions.getLotById, { lotId })).not.toBeNull();
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, {
        auctionId: saleId,
        extendedEndTime: undefined,
        lotNumber: 3,
      })
    );
    await t.run((ctx) =>
      ctx.db.patch("auctions", saleId, { lotCloseGapSeconds: 60 })
    );
    expect(await read()).toMatchObject({ status: "unsold", closesAt: 129000 });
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
    await t.run((ctx) => ctx.db.delete("auctions", saleId));
    expect(await read()).toBeNull();
  });
  it("tracks assignment identity across real unassignment and reassignment, including legacy lots", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = convexTest(schema, modules);
    const now = Date.now();
    const { lotId, saleId } = await t.run(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: "admin",
        name: "Admin",
        role: "admin",
        isVerified: true,
        kycStatus: "verified",
        createdAt: now,
        updatedAt: now,
      });
      const saleId = await ctx.db.insert("auctions", {
        title: "Sale",
        status: "published",
        startTime: now - 1000,
        endTime: now + 3600000,
        createdBy: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const lotId = await ctx.db.insert("lots", {
        title: "Lot",
        make: "Ford",
        model: "A",
        year: 2020,
        operatingHours: 1,
        location: "x",
        reservePrice: 0,
        startingPrice: 100,
        currentPrice: 100,
        minIncrement: 10,
        sellerId: "seller",
        status: "assigned",
        auctionId: saleId,
        images: [],
      });
      return { lotId, saleId };
    });
    const read = () =>
      t.query(internal.auctions.queries.lotPage.getCompactLiveState, {
        lotId,
        auctionId: saleId,
      });
    expect(await read()).toMatchObject({ saleAssignedAt: null });
    const admin = t.withIdentity({ subject: "admin" });
    await admin.mutation(api.auctions.mutations.assignment.unassignLot, {
      lotId,
      auctionId: saleId,
    });
    expect(await read()).toBeNull();
    await t.run((ctx) => ctx.db.patch("auctions", saleId, { status: "draft" }));
    await admin.mutation(api.auctions.mutations.assignment.assignLotToAuction, {
      lotId,
      auctionId: saleId,
    });
    await t.run((ctx) =>
      ctx.db.patch("auctions", saleId, { status: "published" })
    );
    const first = await read();
    expect(first?.saleAssignedAt).toBe(now);
    await admin.mutation(api.auctions.mutations.assignment.unassignLot, {
      lotId,
      auctionId: saleId,
    });
    await t.run((ctx) => ctx.db.patch("auctions", saleId, { status: "draft" }));
    await admin.mutation(api.auctions.mutations.assignment.assignLotToAuction, {
      lotId,
      auctionId: saleId,
    });
    await t.run((ctx) =>
      ctx.db.patch("auctions", saleId, { status: "published" })
    );
    expect((await read())?.saleAssignedAt).toBe(now + 1);
  });

  it("tracks the sale opening time through the actual admin schedule writer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = convexTest(schema, modules);
    const now = Date.now();
    const { lotId, saleId } = await t.run(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: "admin",
        role: "admin",
        isVerified: true,
        createdAt: now,
        updatedAt: now,
      });
      const createdSale = await ctx.db.insert("auctions", {
        title: "Sale",
        status: "published",
        startTime: now + 100000,
        endTime: now + 10000000,
        createdBy: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const createdLot = await ctx.db.insert("lots", {
        title: "Lot",
        make: "Ford",
        model: "A",
        year: 2020,
        operatingHours: 1,
        location: "x",
        reservePrice: 0,
        startingPrice: 100,
        currentPrice: 100,
        minIncrement: 10,
        sellerId: "seller",
        status: "assigned",
        auctionId: createdSale,
        lotNumber: 2,
        images: [],
      });
      return { lotId: createdLot, saleId: createdSale };
    });
    const read = () =>
      t.query(internal.auctions.queries.lotPage.getCompactLiveState, {
        lotId,
        auctionId: saleId,
      });
    expect(await read()).toMatchObject({ startsAt: now + 100000 });
    await t
      .withIdentity({ subject: "admin" })
      .mutation(api.auctions.mutations.adminCrud.updateAuction, {
        auctionId: saleId,
        startTime: now + 200000,
        endTime: now + 11000000,
        lotCloseGapSeconds: 30,
      });
    expect(await read()).toMatchObject({
      startsAt: now + 200000,
      closesAt: now + 11030000,
    });
    vi.setSystemTime(now + 300000);
    await expect(
      t
        .withIdentity({ subject: "admin" })
        .mutation(api.auctions.mutations.adminCrud.updateAuction, {
          auctionId: saleId,
          startTime: now + 400000,
        })
    ).rejects.toThrow();
    expect(await read()).toMatchObject({
      startsAt: now + 200000,
      closesAt: now + 11030000,
    });
    await t.run((ctx) =>
      ctx.db.patch("auctions", saleId, { status: "closed" })
    );
    expect(await read()).toMatchObject({
      startsAt: now + 200000,
      saleStatus: "closed",
    });
  });

  it("distinguishes actual early closure from normal unsold settlement", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const { saleId, earlyId, dueId } = await t.run(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: "admin",
        name: "Admin",
        role: "admin",
        isVerified: true,
        kycStatus: "verified",
        createdAt: now,
        updatedAt: now,
      });
      const saleId = await ctx.db.insert("auctions", {
        title: "Sale",
        status: "published",
        startTime: now - 10000,
        endTime: now + 3600000,
        createdBy: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const lot = {
        title: "Lot",
        make: "Ford",
        model: "A",
        year: 2020,
        operatingHours: 1,
        location: "x",
        reservePrice: 0,
        startingPrice: 100,
        currentPrice: 100,
        minIncrement: 10,
        sellerId: "seller",
        status: "assigned" as const,
        auctionId: saleId,
        images: [],
      };
      const earlyId = await ctx.db.insert("lots", lot);
      const dueId = await ctx.db.insert("lots", {
        ...lot,
        extendedEndTime: now - 1,
      });
      return { saleId, earlyId, dueId };
    });
    const read = (lotId: typeof earlyId) =>
      t.query(internal.auctions.queries.lotPage.getCompactLiveState, {
        lotId,
        auctionId: saleId,
      });
    await t
      .withIdentity({ subject: "admin" })
      .mutation(api.auctions.mutations.publish.closeLotEarly, {
        lotId: earlyId,
      });
    expect(await read(earlyId)).toMatchObject({
      status: "unsold",
      closesAt: now + 3600000,
    });
    await t.run((ctx) =>
      ctx.db.patch("auctions", saleId, { endTime: now - 1 })
    );
    await t.mutation(internal.auctions.internal.settleDueLot, {
      lotId: dueId,
      now,
    });
    expect(await read(dueId)).toBeNull();
    expect(
      await t.query(api.auctions.getLotById, { lotId: dueId })
    ).not.toBeNull();
  });

  it("keeps public-only visibility distinct from privileged detail access", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const { lotId, saleId } = await t.run(async (ctx) => {
      for (const [userId, role] of [
        ["admin", "admin"],
        ["seller", "seller"],
      ] as const) {
        await ctx.db.insert("profiles", {
          userId,
          name: userId,
          role,
          isVerified: true,
          kycStatus: "verified",
          createdAt: now,
          updatedAt: now,
        });
      }
      const saleId = await ctx.db.insert("auctions", {
        title: "Sale",
        status: "draft",
        startTime: now,
        endTime: now + 1000,
        createdBy: "admin",
        createdAt: now,
        updatedAt: now,
      });
      const lotId = await ctx.db.insert("lots", {
        title: "Lot",
        make: "Ford",
        model: "A",
        year: 2020,
        operatingHours: 1,
        location: "x",
        reservePrice: 0,
        startingPrice: 100,
        currentPrice: 100,
        minIncrement: 10,
        sellerId: "seller",
        status: "assigned",
        auctionId: saleId,
        images: [],
      });
      return { lotId, saleId };
    });
    const compact = () =>
      t.query(internal.auctions.queries.lotPage.getCompactLiveState, {
        lotId,
        auctionId: saleId,
      });
    expect(await compact()).toBeNull();
    expect(await t.query(api.auctions.getLotById, { lotId })).toBeNull();
    for (const subject of ["admin", "seller"]) {
      expect(
        await t
          .withIdentity({ subject })
          .query(api.auctions.getLotById, { lotId })
      ).not.toBeNull();
    }
    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", saleId, { status: "published" });
      await ctx.db.patch("lots", lotId, { hiddenByFlags: true });
    });
    expect(await compact()).toBeNull();
    expect(await t.query(api.auctions.getLotById, { lotId })).toBeNull();
    expect(
      await t
        .withIdentity({ subject: "admin" })
        .query(api.auctions.getLotById, { lotId })
    ).not.toBeNull();
    await t.run((ctx) => ctx.db.delete("lots", lotId));
    expect(await compact()).toBeNull();
    expect(await t.query(api.auctions.getLotById, { lotId })).toBeNull();
  });
});
