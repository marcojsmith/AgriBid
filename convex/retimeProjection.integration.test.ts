/// <reference types="vite/client" />
import { describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import { createTestContext, drain } from "./auctions/settlement.helpers";

async function fixture() {
  const t = createTestContext(true);
  await t.mutation(internal.wbtImport.ensureSeller, {});
  const saleId = await t.mutation(internal.wbtImport.upsertSale, {
    seedId: "wbt:sale:retime-projection",
    role: "live",
    closedOrder: 0,
    title: "Sale",
    description: "Sale",
  });
  const ids = await t.run(async (ctx) => {
    const result = [];
    for (let i = 0; i < 119; i++) {
      const lotId = await ctx.db.insert("lots", {
        title: `Lot ${String(i)}`,
        description: "x".repeat(5000),
        make: "M",
        model: "X",
        year: 2020,
        operatingHours: 1,
        location: "Pretoria",
        sellerId: "wbt-seller",
        auctionId: saleId,
        saleAssignedAt: 42,
        lotNumber: Math.min(i + 1, 100),
        status: "assigned",
        startingPrice: 1000,
        currentPrice: 1200,
        reservePrice: 0,
        minIncrement: 100,
        createdAt: 1,
        images: { additional: [] },
        extendedEndTime: 5000,
      });
      result.push(lotId);
      for (const bidderId of ["mock-buyer-1", "real-buyer"]) {
        await ctx.db.insert("bids", {
          lotId,
          saleAssignedAt: 42,
          bidderId,
          amount: 1200,
          timestamp: 1,
          status: "valid",
        });
        await ctx.db.insert("watchlist", { lotId, userId: bidderId });
      }
      for (let n = 0; n < 2; n++)
        await ctx.db.insert("browseProjection", {
          lotId,
          saleId,
          startsAt: 1,
          closesAt: 2,
        });
    }
    return result;
  });
  return { t, saleId, ids };
}

describe("demo retiming projection", () => {
  it("rejects malformed continuations without moving the sale", async () => {
    const f = await fixture();
    const before = await f.t.run((ctx) => ctx.db.get("auctions", f.saleId));
    await expect(
      f.t.mutation(internal.wbtDemo.retimeBatch, {
        auctionId: f.saleId,
        role: "closed",
        startTime: 10000,
        endTime: 20000,
        status: "closed",
        cursor: null,
        delta: 1,
      })
    ).rejects.toThrow("Invalid demo retiming continuation");
    expect(await f.t.run((ctx) => ctx.db.get("auctions", f.saleId))).toEqual(
      before
    );
  });

  it("shifts each closed lot and demo bid once across pages", async () => {
    vi.useFakeTimers();
    try {
      const f = await fixture();
      const sale = await f.t.run(async (ctx) => {
        for (const id of f.ids)
          await ctx.db.patch("lots", id, { settledAt: 500 });
        return await ctx.db.get("auctions", f.saleId);
      });
      if (!sale) throw new Error("Missing sale");
      const delta = 20000 - sale.endTime;
      await f.t.mutation(internal.wbtDemo.retimeBatch, {
        auctionId: f.saleId,
        role: "closed",
        startTime: 10000,
        endTime: 20000,
        status: "closed",
        cursor: null,
      });
      await drain(f.t);
      const state = await f.t.run(async (ctx) => ({
        lots: await ctx.db.query("lots").collect(),
        bids: await ctx.db.query("bids").collect(),
      }));
      expect(state.lots.every((lot) => lot.settledAt === 500 + delta)).toBe(
        true
      );
      expect(
        state.bids.every(
          (bid) =>
            bid.timestamp === (bid.bidderId === "real-buyer" ? 1 : 1 + delta)
        )
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it("stops a queued legacy continuation without changing any data or scheduling more work", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    const f = await fixture();
    const before = await f.t.run(async (ctx) => ({
      sale: await ctx.db.get("auctions", f.saleId),
      lots: await ctx.db.query("lots").collect(),
      bids: await ctx.db.query("bids").collect(),
      jobs: await ctx.db.system.query("_scheduled_functions").collect(),
    }));
    await f.t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: f.saleId,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      afterLotNumber: 98,
      delta: 100,
    });
    const after = await f.t.run(async (ctx) => ({
      sale: await ctx.db.get("auctions", f.saleId),
      lots: await ctx.db.query("lots").collect(),
      bids: await ctx.db.query("bids").collect(),
      jobs: await ctx.db.system.query("_scheduled_functions").collect(),
    }));
    expect(after).toEqual(before);
    expect(warning).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        auctionId: f.saleId,
        role: "upcoming",
        afterLotNumber: 98,
        delta: 100,
        phase: "continuation",
        startTime: 10000,
        endTime: 20000,
      })
    );
    await f.t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: f.saleId,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      afterLotNumber: 0,
    });
    expect(await f.t.run((ctx) => ctx.db.get("auctions", f.saleId))).toEqual(
      before.sale
    );
    expect(warning).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        auctionId: f.saleId,
        phase: "first",
        afterLotNumber: 0,
      })
    );
    expect(
      await f.t.run(async (ctx) => ({
        sale: await ctx.db.get("auctions", f.saleId),
        lots: await ctx.db.query("lots").collect(),
        bids: await ctx.db.query("bids").collect(),
        jobs: await ctx.db.system.query("_scheduled_functions").collect(),
      }))
    ).toEqual(before);
    warning.mockRestore();
  });

  it("processes unnumbered lots and a duplicate group larger than a page", async () => {
    vi.useFakeTimers();
    try {
      const f = await fixture();
      await f.t.run(async (ctx) => {
        for (const [index, id] of f.ids.entries()) {
          await ctx.db.patch("lots", id, {
            lotNumber: index < 3 ? undefined : 5,
          });
        }
      });
      await f.t.mutation(internal.wbtDemo.retimeBatch, {
        auctionId: f.saleId,
        role: "upcoming",
        startTime: 10000,
        endTime: 20000,
        status: "published",
        cursor: null,
      });
      await drain(f.t);
      const state = await f.t.run(async (ctx) => ({
        bids: await ctx.db.query("bids").collect(),
        rows: await ctx.db.query("browseProjection").collect(),
      }));
      expect(state.bids).toHaveLength(f.ids.length);
      expect(state.bids.every((bid) => bid.bidderId === "real-buyer")).toBe(
        true
      );
      expect(state.rows).toHaveLength(f.ids.length);
    } finally {
      vi.useRealTimers();
    }
  });
  it("reconciles a populated batch within simulated headroom while preserving real bids", async () => {
    const f = await fixture();
    const metrics = await f.t.run(async (ctx) => {
      await ctx.runMutation(internal.wbtDemo.retimeBatch, {
        auctionId: f.saleId,
        role: "live",
        startTime: 10000,
        endTime: 20000,
        status: "published",
        cursor: null,
      });
      return ctx.meta.getTransactionMetrics();
    });

    for (const metric of Object.values(metrics))
      expect(metric.used).toBeLessThan((metric.used + metric.remaining) * 0.75);
    const state = await f.t.run(async (ctx) => ({
      rows: await ctx.db.query("browseProjection").collect(),
      bids: await ctx.db.query("bids").collect(),
      lots: await ctx.db.query("lots").collect(),
    }));
    expect(state.rows).toHaveLength(138);
    expect(
      state.rows.filter(
        (row) => row.startsAt === 10000 && row.closesAt === 5000
      )
    ).toHaveLength(100);
    expect(state.bids).toHaveLength(138);
    expect(
      state.bids.filter((bid) => bid.bidderId === "real-buyer")
    ).toHaveLength(119);
    expect(state.lots).toHaveLength(119);
  });
  it("removes closed-sale rows and leaves duplicate overflow for repair", async () => {
    const f = await fixture();
    await f.t.run(async (ctx) => {
      await ctx.db.insert("browseProjection", {
        lotId: f.ids[0],
        saleId: f.saleId,
        startsAt: 1,
        closesAt: 2,
      });
    });
    await f.t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: f.saleId,
      role: "closed",
      startTime: 10000,
      endTime: 20000,
      status: "closed",
      cursor: null,
    });
    const state = await f.t.run(async (ctx) => ({
      rows: await ctx.db.query("browseProjection").collect(),
      bids: await ctx.db.query("bids").collect(),
      lots: await ctx.db.query("lots").collect(),
    }));
    expect(state.rows).toHaveLength(41);
    expect(state.rows.filter((row) => row.lotId === f.ids[0])).toHaveLength(3);
    expect(state.bids).toHaveLength(238);
    expect(state.lots).toHaveLength(119);
  });
  it("projects a reopened lot after the final reset and removes hidden rows", async () => {
    const f = await fixture();
    await f.t.run(async (ctx) => {
      const bids = await ctx.db
        .query("bids")
        .withIndex("by_lot", (q) => q.eq("lotId", f.ids[0]))
        .collect();
      for (const bid of bids) await ctx.db.delete("bids", bid._id);
      await ctx.db.patch("lots", f.ids[0], { status: "under_consideration" });
      await ctx.db.patch("lots", f.ids[1], { hiddenByFlags: true });
    });
    await f.t.mutation(internal.wbtDemo.retimeBatch, {
      auctionId: f.saleId,
      role: "upcoming",
      startTime: 10000,
      endTime: 20000,
      status: "published",
      cursor: null,
    });
    const state = await f.t.run(async (ctx) => ({
      lot: await ctx.db.get("lots", f.ids[0]),
      rows: await ctx.db.query("browseProjection").collect(),
    }));
    expect(state.lot?.status).toBe("assigned");
    expect(state.rows.find((row) => row.lotId === f.ids[0])).toMatchObject({
      startsAt: 10000,
      closesAt: 20000,
    });
    expect(state.rows.some((row) => row.lotId === f.ids[1])).toBe(false);
  });
  it("reconciles the next batch after leaving it stale in the first transaction", async () => {
    vi.useFakeTimers();
    try {
      const f = await fixture();
      await f.t.run(async (ctx) => {
        await ctx.db.patch("lots", f.ids[118], { lotNumber: 101 });
      });
      const args = {
        auctionId: f.saleId,
        role: "upcoming" as const,
        startTime: 10000,
        endTime: 20000,
        status: "published" as const,
        cursor: null,
      };
      await f.t.mutation(internal.wbtDemo.retimeBatch, args);
      const rows = () =>
        f.t.run((ctx) => ctx.db.query("browseProjection").collect());
      expect(
        (await rows()).filter((row) => row.lotId === f.ids[118])
      ).toHaveLength(2);
      expect(
        (await rows()).find((row) => row.lotId === f.ids[118])?.startsAt
      ).toBe(1);
      await drain(f.t);
      const updated = (await rows()).filter((row) => row.lotId === f.ids[118]);
      expect(updated).toHaveLength(1);
      expect(updated[0]).toMatchObject({ startsAt: 10000, closesAt: 5000 });
    } finally {
      vi.useRealTimers();
    }
  });
  it("rolls back source and projection writes when the enclosing transaction fails", async () => {
    const f = await fixture();
    const before = await f.t.run(async (ctx) => ({
      sale: await ctx.db.get("auctions", f.saleId),
      rows: await ctx.db.query("browseProjection").collect(),
      bids: await ctx.db.query("bids").collect(),
      lots: await ctx.db.query("lots").collect(),
    }));
    await expect(
      f.t.run(async (ctx) => {
        await ctx.runMutation(internal.wbtDemo.retimeBatch, {
          auctionId: f.saleId,
          role: "live",
          startTime: 10000,
          endTime: 20000,
          status: "published",
          cursor: null,
        });
        throw new Error("forced rollback");
      })
    ).rejects.toThrow("forced rollback");
    const after = await f.t.run(async (ctx) => ({
      sale: await ctx.db.get("auctions", f.saleId),
      rows: await ctx.db.query("browseProjection").collect(),
      bids: await ctx.db.query("bids").collect(),
      lots: await ctx.db.query("lots").collect(),
    }));
    expect(after).toEqual(before);
  });
});
