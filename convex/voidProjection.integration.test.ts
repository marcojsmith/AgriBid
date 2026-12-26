/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

async function fixture(
  status: "assigned" | "under_consideration",
  count = 2,
  ambiguous = false
) {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("profiles", {
      userId: "admin",
      role: "admin",
      isVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    const saleId = await ctx.db.insert("auctions", {
      title: "Sale",
      status: "published",
      startTime: now - 10000,
      endTime: now + 60000,
      createdBy: "admin",
      createdAt: now,
      updatedAt: now,
    });
    const lotId = await ctx.db.insert("lots", {
      title: "Lot",
      make: "M",
      model: "M",
      year: 2020,
      operatingHours: 1,
      location: "L",
      startingPrice: 100,
      reservePrice: 200,
      currentPrice: 120,
      minIncrement: 10,
      sellerId: "seller",
      images: { additional: [] },
      status,
      auctionId: ambiguous ? undefined : saleId,
      saleAssignedAt: ambiguous ? undefined : now - 5000,
      winnerId: "buyer",
      considerationDeadline: now + 60000,
    });
    const bidId = await ctx.db.insert("bids", {
      lotId,
      bidderId: "buyer",
      amount: 120,
      timestamp: now,
      status: "valid",
      saleAssignedAt: ambiguous ? undefined : now - 5000,
    });
    for (let i = 0; i < count; i++)
      await ctx.db.insert("browseProjection", {
        lotId,
        saleId,
        startsAt: 0,
        closesAt: 1,
      });
    return { lotId, bidId, saleId, now };
  });
  const rows = () => t.run((ctx) => ctx.db.query("browseProjection").collect());
  const lot = () => t.run((ctx) => ctx.db.get("lots", ids.lotId));
  const admin = t.withIdentity({ subject: "admin" });
  const voidBid = () =>
    admin.mutation(api.admin.mutations.voidBid, {
      bidId: ids.bidId,
      reason: "invalid",
    });
  return { t, admin, ...ids, rows, lot, voidBid };
}

describe("bid void projection synchronization", () => {
  it("reconciles the live lot after recalculating its price", async () => {
    const f = await fixture("assigned");
    await f.voidBid();
    expect(await f.lot()).toMatchObject({
      status: "assigned",
      currentPrice: 100,
    });
    expect(await f.rows()).toMatchObject([
      {
        lotId: f.lotId,
        saleId: f.saleId,
        startsAt: f.now - 10000,
        closesAt: f.now + 60000,
      },
    ]);
  });

  it("removes stale rows when an ambiguous consideration void goes to review", async () => {
    const f = await fixture("under_consideration", 2, true);
    await f.voidBid();
    expect((await f.lot())?.status).toBe("pending_review");
    expect(await f.rows()).toEqual([]);
  });

  it("removes stale rows when another bid remains under consideration", async () => {
    const f = await fixture("under_consideration");
    await f.t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId: f.lotId,
        bidderId: "other",
        amount: 110,
        timestamp: f.now - 1,
        status: "valid",
        saleAssignedAt: f.now - 5000,
      });
    });
    await f.voidBid();
    expect(await f.lot()).toMatchObject({
      status: "under_consideration",
      currentPrice: 110,
      winnerId: "other",
    });
    expect(await f.rows()).toEqual([]);
  });

  it("removes stale rows when the last consideration bid is voided", async () => {
    const f = await fixture("under_consideration");
    await f.voidBid();
    expect((await f.lot())?.status).toBe("unsold");
    expect(await f.rows()).toEqual([]);
  });

  it("preserves duplicate overflow and refuses unauthorized writes", async () => {
    const f = await fixture("under_consideration", 3, true);
    await expect(
      f.t
        .withIdentity({ subject: "other" })
        .mutation(api.admin.mutations.voidBid, {
          bidId: f.bidId,
          reason: "invalid",
        })
    ).rejects.toThrow();
    expect((await f.lot())?.status).toBe("under_consideration");
    await f.voidBid();
    expect((await f.lot())?.status).toBe("pending_review");
    expect(await f.rows()).toHaveLength(3);
  });

  it("rolls source and projection back together", async () => {
    const f = await fixture("under_consideration", 2, true);
    await expect(
      f.admin.run(async (ctx) => {
        await ctx.runMutation(api.admin.mutations.voidBid, {
          bidId: f.bidId,
          reason: "invalid",
        });
        throw new Error("abort");
      })
    ).rejects.toThrow("abort");
    expect((await f.lot())?.status).toBe("under_consideration");
    expect(await f.rows()).toHaveLength(2);
    expect((await f.t.run((ctx) => ctx.db.get("bids", f.bidId)))?.status).toBe(
      "valid"
    );
  });

  it.each(["assigned", "under_consideration"] as const)(
    "keeps populated %s voids under simulated headroom",
    async (status) => {
      const f = await fixture(status, 2, status === "under_consideration");
      const metrics = await f.admin.run(async (ctx) => {
        await ctx.runMutation(api.admin.mutations.voidBid, {
          bidId: f.bidId,
          reason: "invalid",
        });
        return await ctx.meta.getTransactionMetrics();
      });
      for (const metric of Object.values(metrics))
        expect(metric.used).toBeLessThan(
          (metric.used + metric.remaining) * 0.75
        );
      expect(await f.rows()).toHaveLength(status === "assigned" ? 1 : 0);
    }
  );
});
