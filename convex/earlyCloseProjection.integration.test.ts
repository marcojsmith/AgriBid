/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

import { api, internal } from "./_generated/api";
import {
  ADMIN,
  HOUR,
  PRICE,
  addHeavyFees,
  createLots,
  createSale,
  createTestContext,
  giveEachWinnerADeposit,
} from "./auctions/settlement.helpers";

type Outcome = "sold" | "unsold" | "under_consideration" | "pending_review";

async function fixture(outcome: Outcome, count = 2) {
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
  const [lotId] = await createLots(t, saleId, 1, {
    withBid: outcome === "sold" || outcome === "under_consideration",
    unverifiable: outcome === "pending_review",
    extendsInMs: 2 * HOUR,
  });
  if (outcome === "sold") {
    await addHeavyFees(t);
    await giveEachWinnerADeposit(t, [lotId]);
  }
  await t.run(async (ctx) => {
    if (outcome === "under_consideration")
      await ctx.db.patch("lots", lotId, { reservePrice: PRICE * 2 });
    for (let i = 0; i < count; i++)
      await ctx.db.insert("browseProjection", {
        lotId,
        saleId,
        startsAt: 1,
        closesAt: 2,
      });
  });
  const admin = t.withIdentity({ subject: ADMIN });
  const rows = () => t.run((ctx) => ctx.db.query("browseProjection").collect());
  const lot = () => t.run((ctx) => ctx.db.get("lots", lotId));
  return { t, admin, lotId, rows, lot };
}

describe("early close projection synchronization", () => {
  it.each(["sold", "unsold", "under_consideration", "pending_review"] as const)(
    "removes populated rows on %s within simulated headroom",
    async (outcome) => {
      const f = await fixture(outcome);
      const { result, metrics } = await f.admin.run(async (ctx) => {
        const closure = await ctx.runMutation(api.auctions.closeLotEarly, {
          lotId: f.lotId,
        });
        return {
          result: closure,
          metrics: await ctx.meta.getTransactionMetrics(),
        };
      });
      expect(result).toMatchObject({ success: true, finalStatus: outcome });
      expect((await f.lot())?.status).toBe(outcome);
      for (const metric of Object.values(metrics))
        expect(metric.used).toBeLessThan(
          (metric.used + metric.remaining) * 0.75
        );
      expect(await f.rows()).toEqual([]);
    }
  );
  it("leaves overflow untouched and rejects unauthorized calls", async () => {
    const f = await fixture("unsold", 3);
    const result = await f.t
      .withIdentity({ subject: "other" })
      .mutation(api.auctions.closeLotEarly, { lotId: f.lotId });
    expect(result.success).toBe(false);
    expect((await f.lot())?.status).toBe("assigned");
    await f.admin.mutation(api.auctions.closeLotEarly, { lotId: f.lotId });
    expect((await f.lot())?.status).toBe("unsold");
    expect(await f.rows()).toHaveLength(3);
  });
  it("rolls back the source and projection together", async () => {
    const f = await fixture("unsold");
    await expect(
      f.admin.run(async (ctx) => {
        await ctx.runMutation(api.auctions.closeLotEarly, { lotId: f.lotId });
        throw new Error("abort");
      })
    ).rejects.toThrow("abort");
    expect((await f.lot())?.status).toBe("assigned");
    expect(await f.rows()).toHaveLength(2);
  });
  it("does not repeat an early close", async () => {
    const f = await fixture("unsold");
    expect(
      (await f.admin.mutation(api.auctions.closeLotEarly, { lotId: f.lotId }))
        .success
    ).toBe(true);
    expect(
      (await f.admin.mutation(api.auctions.closeLotEarly, { lotId: f.lotId }))
        .success
    ).toBe(false);
    expect(await f.rows()).toEqual([]);
  });
  it("keeps one outcome when early closes overlap", async () => {
    const f = await fixture("unsold");
    const results = await Promise.allSettled([
      f.admin.mutation(api.auctions.closeLotEarly, { lotId: f.lotId }),
      f.admin.mutation(api.auctions.closeLotEarly, { lotId: f.lotId }),
    ]);
    expect(
      results.filter((r) => r.status === "fulfilled" && r.value.success)
    ).toHaveLength(1);
    expect((await f.lot())?.status).toBe("unsold");
    expect(await f.rows()).toEqual([]);
  });
  it("keeps a closed lot out when reconciliation overlaps closure", async () => {
    const f = await fixture("unsold");
    await Promise.all([
      f.admin.mutation(api.auctions.closeLotEarly, { lotId: f.lotId }),
      f.t.mutation(internal.browseProjection.reconcileLot, { lotId: f.lotId }),
    ]);
    expect((await f.lot())?.status).toBe("unsold");
    expect(await f.rows()).toEqual([]);
  });
  it("rolls back projection cleanup when payment creation fails", async () => {
    const f = await fixture("sold");
    await f.t.run(async (ctx) => {
      const deposit = await ctx.db.query("registrationDeposits").first();
      if (!deposit) throw new Error("missing deposit");
      await ctx.db.insert("registrationDeposits", {
        userId: deposit.userId,
        reference: deposit.reference,
        status: deposit.status,
        amount: deposit.amount,
        receivedAmount: deposit.receivedAmount,
        createdAt: deposit.createdAt,
        updatedAt: deposit.updatedAt,
      });
    });
    await expect(
      f.admin.mutation(api.auctions.closeLotEarly, { lotId: f.lotId })
    ).rejects.toThrow();
    expect((await f.lot())?.status).toBe("assigned");
    expect(await f.rows()).toHaveLength(2);
  });
});
