/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

import { api, internal } from "./_generated/api";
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
  const saleId = await createSale(t, HOUR, "draft");
  const ids = await createLots(t, saleId, count);
  await t.run(async (ctx) => {
    await ctx.db.patch("auctions", saleId, {
      location: "Online",
      lotCloseGapSeconds: 30,
    });
    for (const [i, lotId] of ids.entries()) {
      const images = await Promise.all(
        Array.from({ length: 10 }, (_, photo) =>
          ctx.storage.store(
            new Blob([`${String(i)}-${String(photo)}`], { type: "image/jpeg" })
          )
        )
      );
      await ctx.db.patch("lots", lotId, {
        images,
        province: "gauteng",
        collectionAddress: "encrypted",
        lotNumber: 2 * count - i,
        sellerId: `seller-${String(i)}`,
      });
      await ctx.db.insert("browseProjection", {
        lotId,
        saleId,
        startsAt: 1,
        closesAt: 2,
      });
      await ctx.db.insert("browseProjection", {
        lotId,
        saleId,
        startsAt: 1,
        closesAt: 2,
      });
    }
  });
  return { t, ids, saleId, admin: t.withIdentity({ subject: ADMIN }) };
}
const publish = api.auctions.mutations.adminCrud.publishAuctionContainer;

describe("publication projection", () => {
  it("makes an assigned draft lot visible only after the sale is published", async () => {
    const f = await fixture(1);
    await f.t.run(async (ctx) => {
      for (const row of await ctx.db.query("browseProjection").collect())
        await ctx.db.delete("browseProjection", row._id);
      await ctx.db.patch("lots", f.ids[0], {
        status: "approved",
        auctionId: undefined,
        lotNumber: undefined,
      });
    });
    await f.admin.mutation(
      api.auctions.mutations.assignment.assignLotToAuction,
      { auctionId: f.saleId, lotId: f.ids[0] }
    );
    expect(
      await f.t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toHaveLength(0);
    await f.admin.mutation(publish, { auctionId: f.saleId });
    expect(
      await f.t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toHaveLength(1);
  });
  it("preserves the oversized draft guard and unauthorized rejection", async () => {
    const f = await fixture(101);
    await expect(
      f.t
        .withIdentity({ subject: "other" })
        .mutation(publish, { auctionId: f.saleId })
    ).rejects.toThrow();
    await expect(
      f.admin.mutation(publish, { auctionId: f.saleId })
    ).rejects.toThrow(/100 lots/);
    expect(
      (await f.t.run((ctx) => ctx.db.get("auctions", f.saleId)))?.status
    ).toBe("draft");
    expect(
      await f.t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toHaveLength(202);
  });
  it("leaves duplicate overflow untouched without blocking publication", async () => {
    const f = await fixture(1);
    await f.t.run((ctx) =>
      ctx.db.insert("browseProjection", {
        lotId: f.ids[0],
        saleId: f.saleId,
        startsAt: 1,
        closesAt: 2,
      })
    );
    await f.admin.mutation(publish, { auctionId: f.saleId });
    expect(
      (await f.t.run((ctx) => ctx.db.query("browseProjection").collect())).map(
        (row) => row.closesAt
      )
    ).toEqual([2, 2, 2]);
  });
  it("projects assigned draft lots after publication and numbering", async () => {
    const f = await fixture(2);
    await f.admin.mutation(publish, { auctionId: f.saleId });
    const result = await f.t.run(async (ctx) => ({
      sale: await ctx.db.get("auctions", f.saleId),
      lots: await Promise.all(f.ids.map((id) => ctx.db.get("lots", id))),
      rows: await ctx.db.query("browseProjection").collect(),
    }));
    expect(result.rows).toHaveLength(2);
    expect(result.lots.map((lot) => lot?.lotNumber)).toEqual([2, 1]);
    for (const lot of result.lots) {
      expect(result.rows.find((row) => row.lotId === lot?._id)).toMatchObject({
        startsAt: result.sale?.startTime,
        closesAt:
          (result.sale?.endTime ?? 0) + ((lot?.lotNumber ?? 1) - 1) * 30_000,
      });
    }
  });
  it("rolls publication and rows back together", async () => {
    const f = await fixture(1);
    await expect(
      f.admin.run(async (ctx) => {
        await ctx.runMutation(publish, { auctionId: f.saleId });
        throw new Error("abort");
      })
    ).rejects.toThrow("abort");
    expect(
      (await f.t.run((ctx) => ctx.db.get("auctions", f.saleId)))?.status
    ).toBe("draft");
    expect(
      await f.t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toHaveLength(2);
  });
  it("publishes the maximum sale with populated duplicate rows within simulated headroom", async () => {
    const f = await fixture(100);
    await f.t.run(async (ctx) => {
      for (const lotId of f.ids) {
        await ctx.db.patch("lots", lotId, { description: "x".repeat(5_000) });
      }
    });
    const metrics = await f.admin.run(async (ctx) => {
      await ctx.runMutation(publish, { auctionId: f.saleId });
      return ctx.meta.getTransactionMetrics();
    });
    for (const metric of Object.values(metrics))
      expect(metric.used).toBeLessThan((metric.used + metric.remaining) * 0.75);
    const result = await f.t.run(async (ctx) => ({
      sale: await ctx.db.get("auctions", f.saleId),
      lots: await Promise.all(f.ids.map((id) => ctx.db.get("lots", id))),
      rows: await ctx.db.query("browseProjection").collect(),
    }));
    expect(result.rows).toHaveLength(100);
    for (const [index, lot] of result.lots.entries()) {
      expect(lot?.lotNumber).toBe(100 - index);
      expect(result.rows.find((row) => row.lotId === lot?._id)).toMatchObject({
        startsAt: result.sale?.startTime,
        closesAt: (result.sale?.endTime ?? 0) + (99 - index) * 30_000,
      });
    }
  });
  it("reconciles correctly when publication overlaps a lot reconciliation", async () => {
    const f = await fixture(1);
    await Promise.all([
      f.admin.mutation(publish, { auctionId: f.saleId }),
      f.t.mutation(internal.browseProjection.reconcileLot, { lotId: f.ids[0] }),
    ]);
    expect(
      await f.t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toHaveLength(1);
  });
  it("keeps projection consistent when publication overlaps unassignment", async () => {
    const f = await fixture(1);
    await Promise.allSettled([
      f.admin.mutation(publish, { auctionId: f.saleId }),
      f.admin.mutation(api.auctions.mutations.assignment.unassignLot, {
        auctionId: f.saleId,
        lotId: f.ids[0],
      }),
    ]);
    const state = await f.t.run(async (ctx) => ({
      sale: await ctx.db.get("auctions", f.saleId),
      lot: await ctx.db.get("lots", f.ids[0]),
      rows: await ctx.db.query("browseProjection").collect(),
    }));
    const visible =
      state.sale?.status === "published" && state.lot?.status === "assigned";
    expect(state.rows).toHaveLength(visible ? 1 : 0);
  });
});
