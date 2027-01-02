/// <reference types="vite/client" />

/**
 * Admin fee and error totals served from maintained counters (ADR 0051).
 *
 * Every write path of `lotFees` and `errorReports` must leave the counters
 * equal to a full recount, before and after the backfill.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { calculateAndRecordFees } from "./auctions/settlement/fees";
import { deleteLotFee } from "./lib/adminTotals";
import { createSellerPayout } from "./lib/sellerPayouts";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;
const admin = (t: Ctx) => t.withIdentity({ subject: ADMIN });

/**
 * Deletes a lot's fee ledger rows the way production code must.
 *
 * @param t - Test context
 * @param lotId - The lot
 */
async function deleteFeeRows(t: Ctx, lotId: Id<"lots">): Promise<void> {
  await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("lotFees")
      .withIndex("by_lot", (q) => q.eq("lotId", lotId))
      .collect();
    for (const row of rows) await deleteLotFee(ctx, row);
  });
}

/**
 * Seeds the admin profile.
 *
 * @param t - Test context
 */
async function seedAdmin(t: Ctx): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: ADMIN,
      role: "admin",
      isVerified: true,
      createdAt: 1,
      updatedAt: 1,
    });
  });
}

/**
 * Seeds a sold lot.
 *
 * @param t - Test context
 * @param overrides - Fields to change
 * @returns The lot id
 */
async function seedLot(
  t: Ctx,
  overrides: Partial<Doc<"lots">> = {}
): Promise<Id<"lots">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("lots", {
      title: "Lot",
      make: "m",
      model: "m",
      year: 2000,
      operatingHours: 1,
      location: "Bethal",
      reservePrice: 1,
      startingPrice: 1,
      currentPrice: 10_000.33,
      minIncrement: 1,
      sellerId: "seller",
      winnerId: "buyer",
      status: "sold",
      images: { additional: [] },
      resolvedBuyerPremiumPct: 0.05,
      resolvedSellerCommissionPct: 0.07,
      ...overrides,
    })
  );
}

/**
 * Seeds an active platform fee row.
 *
 * @param t - Test context
 * @param name - Fee name
 * @param feeType - How the value is applied
 * @param value - Fraction or fixed amount
 * @param appliesTo - Who pays
 */
async function seedPlatformFee(
  t: Ctx,
  name: string,
  feeType: "percentage" | "fixed",
  value: number,
  appliesTo: "buyer" | "seller" | "both"
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("platformFees", {
      name,
      feeType,
      value,
      appliesTo,
      isActive: true,
      visibleToBuyer: true,
      visibleToSeller: true,
      sortOrder: 1,
      createdAt: 1,
      updatedAt: 1,
    });
  });
}

/**
 * Inserts a ledger row the way code from before this change did: no counters.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @param overrides - Fields to change
 */
async function insertUncountedFee(
  t: Ctx,
  lotId: Id<"lots">,
  overrides: Partial<Doc<"lotFees">> = {}
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("lotFees", {
      lotId,
      source: "auction",
      feeName: "Auction Buyer Premium",
      appliedTo: "buyer",
      feeType: "percentage",
      rate: 0.05,
      salePrice: 100,
      calculatedAmount: 0.1,
      createdAt: 1,
      ...overrides,
    });
  });
}

/**
 * Settles a lot's fees.
 *
 * @param t - Test context
 * @param lotId - The lot
 */
async function settle(t: Ctx, lotId: Id<"lots">): Promise<void> {
  await t.run(async (ctx) => {
    const lot = await ctx.db.get("lots", lotId);
    if (!lot) throw new Error("no lot");
    await calculateAndRecordFees(ctx, lot);
  });
}

/**
 * The stats a full recount of the ledger gives, in whole cents.
 *
 * @param t - Test context
 * @returns The same shape as `getFeeStats`
 */
async function recount(t: Ctx) {
  const rows = await t.run((ctx) => ctx.db.query("lotFees").collect());
  const cents = (list: Doc<"lotFees">[]) =>
    list.reduce((sum, r) => sum + Math.round(r.calculatedAmount * 100), 0);
  const names = [...new Set(rows.map((r) => r.feeName))];
  return {
    totalFeesCollected: cents(rows) / 100,
    buyerFeesTotal: cents(rows.filter((r) => r.appliedTo === "buyer")) / 100,
    sellerFeesTotal: cents(rows.filter((r) => r.appliedTo === "seller")) / 100,
    feeBreakdown: names.map((feeName) => {
      const own = rows.filter((r) => r.feeName === feeName);
      return { feeName, totalAmount: cents(own) / 100, count: own.length };
    }),
  };
}

const feeStats = (t: Ctx) => admin(t).query(api.admin.getFeeStats, {});
const errorStats = (t: Ctx) =>
  admin(t).query(api.admin.getErrorReportStats, {});

/**
 * Runs both backfills to completion.
 *
 * @param t - Test context
 */
async function backfill(t: Ctx): Promise<void> {
  await t.mutation(internal.adminTotals.backfillLotFeeTotals, {});
  await t.mutation(internal.adminTotals.backfillErrorReportTotals, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

/**
 * Asserts the served fee stats equal a recount and the verify query agrees.
 *
 * @param t - Test context
 */
async function expectFeesExact(t: Ctx): Promise<void> {
  // By name: after a group's first row is deleted the totals keep its place.
  const byName = (stats: Awaited<ReturnType<typeof recount>>) => ({
    ...stats,
    feeBreakdown: [...stats.feeBreakdown].sort((a, b) =>
      a.feeName.localeCompare(b.feeName)
    ),
  });
  expect(byName(await feeStats(t))).toEqual(byName(await recount(t)));
  const verdict = await t.query(internal.adminTotals.verifyLotFeeTotals, {});
  expect(verdict).toMatchObject({ ready: true, matches: true, uncounted: 0 });
}

/**
 * Asserts the served error stats equal a recount and the verify action agrees.
 *
 * @param t - Test context
 */
async function expectErrorsExact(t: Ctx): Promise<void> {
  const rows = await t.run((ctx) => ctx.db.query("errorReports").collect());
  const of = (status: string) => rows.filter((r) => r.status === status).length;
  expect(await errorStats(t)).toEqual({
    pending: of("pending"),
    processing: of("processing"),
    completed: of("completed"),
    failed: of("failed"),
    total: rows.length,
  });
  const verdict = await t.action(
    internal.adminTotals.verifyErrorReportTotals,
    {}
  );
  expect(verdict).toMatchObject({ ready: true, matches: true, uncounted: 0 });
}

const report = (message: string) => ({
  errorType: "TypeError",
  errorMessage: message,
  breadcrumbs: [],
  metadata: { url: "https://x.test", userAgent: "t", timestamp: 1 },
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-24T10:00:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("lot fee totals", () => {
  it("serves a full recount before the backfill has run", async () => {
    const t = makeContext();
    await seedAdmin(t);
    const lotId = await seedLot(t);
    await insertUncountedFee(t, lotId);
    await settle(t, await seedLot(t));

    const stats = await feeStats(t);
    expect(stats.totalFeesCollected).toBeCloseTo(
      (await recount(t)).totalFeesCollected,
      9
    );
    expect(stats.feeBreakdown.map((f) => f.count)).toEqual([2, 1]);
    expect(
      await t.query(internal.adminTotals.verifyLotFeeTotals, {})
    ).toMatchObject({ ready: false, uncounted: 1 });
  });

  it("counts old rows once, however often the backfill runs", async () => {
    const t = makeContext();
    await seedAdmin(t);
    const lotId = await seedLot(t);
    for (let i = 0; i < 450; i++) await insertUncountedFee(t, lotId);
    await insertUncountedFee(t, lotId, {
      feeName: "Listing",
      appliedTo: "seller",
      calculatedAmount: 0.2,
    });

    await backfill(t);
    await expectFeesExact(t);
    await backfill(t);
    await expectFeesExact(t);
    expect((await feeStats(t)).totalFeesCollected).toBe(45.2);
  });

  it("stays exact when rows are written while the backfill runs", async () => {
    const t = makeContext();
    await seedAdmin(t);
    const lotId = await seedLot(t);
    for (let i = 0; i < 250; i++) await insertUncountedFee(t, lotId);

    await t.mutation(internal.adminTotals.backfillLotFeeTotals, {});
    await settle(t, await seedLot(t));
    // Not ready yet: the screens still recount.
    expect((await feeStats(t)).feeBreakdown.map((f) => f.count)).toEqual([
      251, 1,
    ]);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    await expectFeesExact(t);
  });

  it("counts settlement: fee rows on both sides, fixed and snapshot lines", async () => {
    const t = makeContext();
    await seedAdmin(t);
    await seedPlatformFee(t, "Listing", "fixed", 99.99, "both");
    await seedPlatformFee(t, "Levy", "percentage", 0.0125, "both");
    await backfill(t);

    const lotId = await seedLot(t);
    await settle(t, lotId);
    await settle(t, lotId);
    await settle(t, await seedLot(t, { currentPrice: 33_333.33 }));
    // Buyer and seller percentage rows as the premium and commission.
    await settle(
      t,
      await seedLot(t, {
        resolvedBuyerPremiumPct: undefined,
        resolvedSellerCommissionPct: undefined,
      })
    );

    await expectFeesExact(t);
    // Same order as a recount: the fee name written first comes first.
    expect((await feeStats(t)).feeBreakdown.map((f) => f.feeName)).toEqual(
      (await recount(t)).feeBreakdown.map((f) => f.feeName)
    );
    expect((await feeStats(t)).feeBreakdown.length).toBeGreaterThan(2);
  });

  it("counts the commission row written with a seller payout", async () => {
    const t = makeContext();
    await seedAdmin(t);
    await backfill(t);
    const lotId = await seedLot(t, { resolvedSellerCommissionPct: undefined });
    await t.run(async (ctx) => {
      await ctx.db.insert("settings", {
        key: "seller_commission_pct",
        value: 10,
        updatedAt: 1,
      });
      const paymentId = await ctx.db.insert("lotPayments", {
        lotId,
        buyerId: "buyer",
        sellerId: "seller",
        reference: "AB-1",
        bid: 10_000.33,
        premium: 0,
        vat: 0,
        total: 10_000.33,
        depositCredit: 0,
        amountDue: 10_000.33,
        status: "awaiting",
        payBy: 2,
        createdAt: 1,
        updatedAt: 1,
      });
      const payment = await ctx.db.get("lotPayments", paymentId);
      if (!payment) throw new Error("no payment");
      await createSellerPayout(ctx, payment, Date.now());
    });

    await expectFeesExact(t);
    expect((await feeStats(t)).sellerFeesTotal).toBe(1000.03);
  });

  it("subtracts deleted fee rows", async () => {
    const t = makeContext();
    await seedAdmin(t);
    const demo = await seedLot(t, { seedId: "jd-s780" });
    const kept = await seedLot(t);
    await insertUncountedFee(t, demo, { feeName: "Old only" });
    await backfill(t);
    await settle(t, demo);
    await settle(t, kept);

    await deleteFeeRows(t, demo);

    await expectFeesExact(t);
    expect((await feeStats(t)).feeBreakdown.map((f) => f.count)).toEqual([
      1, 1,
    ]);
  });

  it("subtracts nothing for a deleted row that was never counted", async () => {
    const t = makeContext();
    await seedAdmin(t);
    await settle(t, await seedLot(t));
    const demo = await seedLot(t, { seedId: "jd-s780" });
    await insertUncountedFee(t, demo);
    await deleteFeeRows(t, demo);
    await backfill(t);

    await expectFeesExact(t);
  });

  it.each(["clearAuctions", "clearAllData", "runSeed"] as const)(
    "is empty after the ledger is cleared by %s",
    async (name) => {
      vi.stubEnv("ALLOW_DEV_SEED", "true");
      const t = makeContext();
      await seedAdmin(t);
      await backfill(t);
      await settle(t, await seedLot(t));

      if (name === "runSeed") {
        // The seed needs its mock seller to exist.
        await t.run(async (ctx) => {
          await ctx.db.insert("profiles", {
            userId: "mock-seller",
            email: "mock-seller@farm.com",
            role: "seller",
            isVerified: true,
            createdAt: 1,
            updatedAt: 1,
          });
        });
        await admin(t).mutation(api.seed.runSeed, { clear: true });
      } else {
        await admin(t).mutation(
          name === "clearAllData"
            ? api.seed.clearAllData
            : api.seed.clearAuctions,
          {}
        );
      }
      // `clearAllData` removes the admin profile with the rest.
      const profiles = await t.run((ctx) => ctx.db.query("profiles").collect());
      if (!profiles.some((p) => p.userId === ADMIN)) await seedAdmin(t);

      expect(await t.run((ctx) => ctx.db.query("lotFees").collect())).toEqual(
        []
      );
      await expectFeesExact(t);
    }
  );

  it("does not return the counter marker to the admin lot fee list", async () => {
    const t = makeContext();
    await seedAdmin(t);
    const lotId = await seedLot(t);
    await settle(t, lotId);

    const rows = await admin(t).query(api.admin.getLotFees, { lotId });
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).not.toHaveProperty("counted");
  });
});

describe("error report totals", () => {
  it("serves a full recount before the backfill has run", async () => {
    const t = makeContext();
    await seedAdmin(t);
    await t.mutation(api.errors.submitErrorReport, report("one"));
    expect(await errorStats(t)).toMatchObject({ pending: 1, total: 1 });
  });

  it("counts old reports once and follows every status change", async () => {
    const t = makeContext();
    await seedAdmin(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 120; i++) {
        await ctx.db.insert("errorReports", {
          fingerprint: `old${String(i)}`,
          status: i % 2 === 0 ? "failed" : "completed",
          errorType: "E",
          errorMessage: "old",
          breadcrumbs: [],
          metadata: { url: "u", userAgent: "a", timestamp: 1 },
          instanceCount: 1,
          lastOccurredAt: 1,
          createdAt: 1,
        });
      }
    });
    await backfill(t);
    await expectErrorsExact(t);
    await backfill(t);
    await expectErrorsExact(t);

    // New report, then the same one again (a duplicate is not a new row).
    await t.mutation(api.errors.submitErrorReport, report("alpha"));
    await t.mutation(api.errors.submitErrorReport, report("alpha"));
    await t.mutation(api.errors.submitErrorReport, report("beta"));
    await expectErrorsExact(t);

    const claimed = await t.mutation(
      internal.errors.getPendingReportsToProcess,
      {}
    );
    await expectErrorsExact(t);
    const [first, second] = claimed;
    for (const [report, status] of [
      [first, "completed"],
      [second, "failed"],
      [first, "pending"],
    ] as const) {
      await t.mutation(internal.errors.updateReportStatus, {
        id: report._id,
        status,
      });
    }
    await expectErrorsExact(t);
    expect((await errorStats(t)).total).toBe(122);
  });

  it("moves a report changed before the backfill reaches it", async () => {
    const t = makeContext();
    await seedAdmin(t);
    const id = await t.run((ctx) =>
      ctx.db.insert("errorReports", {
        fingerprint: "old",
        status: "pending",
        errorType: "E",
        errorMessage: "old",
        breadcrumbs: [],
        metadata: { url: "u", userAgent: "a", timestamp: 1 },
        instanceCount: 1,
        lastOccurredAt: 1,
        createdAt: 1,
      })
    );
    await t.mutation(internal.errors.updateReportStatus, {
      id,
      status: "failed",
    });
    await backfill(t);

    await expectErrorsExact(t);
    expect((await errorStats(t)).failed).toBe(1);
  });
});
