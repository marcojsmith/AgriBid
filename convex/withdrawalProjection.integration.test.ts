/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

async function fixture(duplicates = 2) {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const saleId = await ctx.db.insert("auctions", {
      title: "Sale",
      status: "published",
      startTime: now - 1000,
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
      startingPrice: 1,
      reservePrice: 0,
      currentPrice: 1,
      minIncrement: 1,
      sellerId: "seller",
      images: { additional: [] },
      status: "pending_review",
      auctionId: saleId,
      hiddenByFlags: true,
    });
    for (let i = 0; i < duplicates; i++)
      await ctx.db.insert("browseProjection", {
        lotId,
        saleId,
        startsAt: 1,
        closesAt: 2,
      });
    return { lotId, saleId };
  });
  const rows = () => t.run((ctx) => ctx.db.query("browseProjection").collect());
  const lot = () => t.run((ctx) => ctx.db.get("lots", ids.lotId));
  const as = (subject: string) => t.withIdentity({ subject });
  return { t, ...ids, rows, lot, as };
}

describe("withdrawal projection synchronization", () => {
  it("removes stale duplicate projections after withdrawal", async () => {
    const { lotId, rows, lot, as } = await fixture();
    await as("seller").mutation(api.lots.mutations.lifecycle.withdrawLot, {
      lotId,
    });
    expect(await lot()).toMatchObject({
      status: "draft",
      hiddenByFlags: false,
    });
    expect(await rows()).toEqual([]);
  });

  it("keeps overflow untouched while withdrawing", async () => {
    const { lotId, rows, lot, as } = await fixture(3);
    await as("seller").mutation(api.lots.mutations.lifecycle.withdrawLot, {
      lotId,
    });
    expect((await lot())?.status).toBe("draft");
    expect(await rows()).toHaveLength(3);
  });

  it("preserves both on unauthorized, invalid and rolled-back withdrawals", async () => {
    const { lotId, rows, lot, as } = await fixture();
    await expect(
      as("other").mutation(api.lots.mutations.lifecycle.withdrawLot, { lotId })
    ).rejects.toThrow();
    await expect(
      as("seller").run(async (ctx) => {
        await ctx.runMutation(api.lots.mutations.lifecycle.withdrawLot, {
          lotId,
        });
        throw new Error("abort withdrawal");
      })
    ).rejects.toThrow("abort withdrawal");
    expect((await lot())?.status).toBe("pending_review");
    expect(await rows()).toHaveLength(2);
    await as("seller").mutation(api.lots.mutations.lifecycle.withdrawLot, {
      lotId,
    });
    await expect(
      as("seller").mutation(api.lots.mutations.lifecycle.withdrawLot, { lotId })
    ).rejects.toThrow();
    expect(await rows()).toEqual([]);
  });

  it("stays within simulated transaction headroom with duplicate rows", async () => {
    const { lotId, as, rows } = await fixture();
    const metrics = await as("seller").run(async (ctx) => {
      await ctx.runMutation(api.lots.mutations.lifecycle.withdrawLot, {
        lotId,
      });
      return await ctx.meta.getTransactionMetrics();
    });
    for (const metric of Object.values(metrics))
      expect(metric.used).toBeLessThan((metric.used + metric.remaining) * 0.75);
    expect(await rows()).toEqual([]);
  });
});
