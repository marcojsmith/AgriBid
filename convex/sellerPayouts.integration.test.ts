/// <reference types="vite/client" />

/**
 * Seller payouts and sale details end to end (ADR 0021): the live breakdown
 * before payment, the snapshot and due date at confirmation (admin or
 * deposit), the seller's collection date and the admin "Mark paid".
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { applyDepositCredit } from "./lib/lotPayments";
import {
  createSellerPayout,
  livePayoutBreakdown,
  sellerCommissionFor,
} from "./lib/sellerPayouts";
import { calculateAndRecordFees } from "./auctions/settlement/fees";
import { paidAtForDate, sastDateKey } from "./lib/sastDay";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const SELLER = "user_seller";
const BUYER = "user_buyer";
const OTHER = "user_other";
const ADMIN = "user_admin";
const DAY = 24 * 60 * 60 * 1000;

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;
const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

/**
 * Seeds profiles, a sold lot at R 52 000 with an 8% seller commission row in
 * the ledger, and its awaiting payment.
 *
 * @param t - Test context
 * @param options - What to seed
 * @param options.feeRow - Whether to write the seller fee row (default true)
 * @param options.payment - Whether to create the payment (default true)
 * @returns The lot and payment ids
 */
async function seedSale(
  t: Ctx,
  options: { feeRow?: boolean; payment?: boolean } = {}
): Promise<{ lotId: Id<"lots">; paymentId: Id<"lotPayments"> | null }> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    for (const [userId, role] of [
      [SELLER, "seller"],
      [BUYER, "buyer"],
      [OTHER, "seller"],
      [ADMIN, "admin"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: true,
        createdAt: now,
        updatedAt: now,
      });
    }
    const auctionId = await ctx.db.insert("auctions", {
      title: "Tractor & TLB Clearance",
      status: "closed",
      startTime: now - 3 * DAY,
      endTime: now - DAY,
      createdBy: ADMIN,
      createdAt: now,
      updatedAt: now,
    });
    const lotId = await ctx.db.insert("lots", {
      title: "John Deere 1140",
      make: "John Deere",
      model: "1140",
      year: 1985,
      operatingHours: 9000,
      location: "Bethal",
      reservePrice: 40_000,
      startingPrice: 30_000,
      currentPrice: 52_000,
      minIncrement: 1000,
      sellerId: SELLER,
      winnerId: BUYER,
      status: "sold",
      auctionId,
      lotNumber: 4,
      images: { front: "https://img.test/jd.jpg" },
      collectionAddress: "secret-ciphertext",
      createdAt: now,
    });
    if (options.feeRow !== false) {
      await ctx.db.insert("lotFees", {
        lotId,
        source: "auction",
        feeName: "Seller commission",
        appliedTo: "seller",
        feeType: "percentage",
        rate: 0.08,
        salePrice: 52_000,
        calculatedAmount: 4160,
        createdAt: now,
      });
    }
    const paymentId =
      options.payment === false
        ? null
        : await ctx.db.insert("lotPayments", {
            lotId,
            buyerId: BUYER,
            sellerId: SELLER,
            reference: "AB-1042",
            bid: 52_000,
            premium: 6240,
            vat: 936,
            total: 59_176,
            depositCredit: 0,
            amountDue: 59_176,
            status: "awaiting",
            payBy: now + 2 * DAY,
            createdAt: now,
            updatedAt: now,
          });
    return { lotId, paymentId };
  });
}

/**
 * Sets a settings row.
 *
 * @param t - Test context
 * @param key - Setting key
 * @param value - Its value
 */
async function setSetting(t: Ctx, key: string, value: number): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("settings", { key, value, updatedAt: 1 });
  });
}

/**
 * A document's own fields, without `_id` and `_creationTime`, to insert a copy.
 *
 * @param doc - The document
 * @returns Its fields
 */
function withoutSystemFields<T extends { _id: unknown; _creationTime: number }>(
  doc: T
): Omit<T, "_id" | "_creationTime"> {
  const copy: Partial<T> = { ...doc };
  delete copy._id;
  delete copy._creationTime;
  return copy as Omit<T, "_id" | "_creationTime">;
}

/**
 * Creates the payout of a seeded sale.
 *
 * @param t - Test context
 * @param paymentId - The lot's payment
 * @returns The payout row
 */
async function confirm(
  t: Ctx,
  paymentId: Id<"lotPayments"> | null
): Promise<Doc<"sellerPayouts"> | null> {
  return await t.run(async (ctx) => {
    const payment = paymentId
      ? await ctx.db.get("lotPayments", paymentId)
      : null;
    if (!payment) throw new Error("no payment");
    return await createSellerPayout(ctx, payment, 1000);
  });
}

/**
 * The fee ledger and its counter.
 *
 * @param t - Test context
 * @returns Every ledger row and the seller total
 */
async function ledger(t: Ctx) {
  return await t.run(async (ctx) => {
    const counter = await ctx.db
      .query("counters")
      .withIndex("by_name", (q) => q.eq("name", "lotFees"))
      .unique();
    return {
      rows: await ctx.db.query("lotFees").collect(),
      sellerTotal: counter?.sellerTotal ?? 0,
    };
  });
}

/**
 * Adds an active platform fee charged to sellers.
 *
 * @param t - Test context
 * @param feeType - Percentage (a fraction) or a fixed amount
 * @param value - Its value
 */
async function addSellerFee(
  t: Ctx,
  feeType: "percentage" | "fixed",
  value: number
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("platformFees", {
      name: `Seller ${feeType} fee`,
      feeType,
      value,
      appliesTo: "seller",
      isActive: true,
      visibleToBuyer: false,
      visibleToSeller: true,
      sortOrder: 1,
      createdAt: 1,
      updatedAt: 1,
    });
  });
}

describe("setting-based seller commission in the fee ledger", () => {
  it("writes the row and counter once, without changing the payout", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t, { feeRow: false });
    await setSetting(t, "seller_commission_pct", 10);
    const before = await t.run(
      async (ctx) => await livePayoutBreakdown(ctx, { _id: lotId }, 52_000)
    );

    const payout = await confirm(t, paymentId);

    expect(payout).toMatchObject(before);
    expect(before.commission).toBe(5200);
    const written = await ledger(t);
    expect(written.rows).toHaveLength(1);
    expect(written.rows[0]).toMatchObject({
      lotId,
      source: "platform",
      feeName: "Seller Commission",
      appliedTo: "seller",
      feeType: "percentage",
      rate: 0.1,
      salePrice: 52_000,
      calculatedAmount: 5200,
      createdAt: 1000,
    });
    expect(written.rows[0]?.feeId).toBeUndefined();
    expect(written.sellerTotal).toBe(5200);

    expect((await confirm(t, paymentId))?._id).toBe(payout?._id);
    expect(await ledger(t)).toEqual(written);
  });

  it("reads the same commission back from the row, to the cent", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t, { feeRow: false });
    await t.run(async (ctx) => {
      if (!paymentId) throw new Error("no payment");
      await ctx.db.patch("lotPayments", paymentId, { bid: 1001 });
      await ctx.db.insert("settings", {
        key: "seller_commission_pct",
        value: 1.5,
        updatedAt: 1,
      });
    });

    const payout = await confirm(t, paymentId);
    const after = await t.run(
      async (ctx) => await sellerCommissionFor(ctx, { _id: lotId }, 1001)
    );

    expect(payout?.commission).toBe(15.02);
    expect(after).toEqual({
      commission: 15.02,
      commissionRate: 0.015,
      source: "ledger",
    });
    expect((await ledger(t)).sellerTotal).toBe(15.02);
  });

  it("adds no second seller row when fees are calculated again", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t, { feeRow: false });
    await setSetting(t, "seller_commission_pct", 10);
    await confirm(t, paymentId);
    await addSellerFee(t, "percentage", 0.03);
    await addSellerFee(t, "fixed", 500);

    await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", lotId);
      if (!lot) throw new Error("no lot");
      await calculateAndRecordFees(ctx, lot, 52_000);
    });

    const written = await ledger(t);
    expect(written.rows.filter((row) => row.appliedTo === "seller")).toEqual([
      expect.objectContaining({ calculatedAmount: 5200 }),
    ]);
    expect(written.sellerTotal).toBe(5200);
  });

  it("writes no extra row for a lot charged by its snapshot", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t, { feeRow: false });
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { resolvedSellerCommissionPct: 0.06 });
    });

    expect((await confirm(t, paymentId))?.commission).toBe(3120);
    expect(await ledger(t)).toEqual({ rows: [], sellerTotal: 0 });
  });

  it("writes no extra row when settlement wrote seller fee rows", async () => {
    const t = makeContext();
    const { paymentId } = await seedSale(t);

    expect((await confirm(t, paymentId))?.commission).toBe(4160);
    const written = await ledger(t);
    expect(written.rows).toHaveLength(1);
    expect(written.sellerTotal).toBe(0);
  });

  it("writes no row for a zero commission", async () => {
    const t = makeContext();
    const { paymentId } = await seedSale(t, { feeRow: false });
    await setSetting(t, "seller_commission_pct", 0);

    expect((await confirm(t, paymentId))?.commission).toBe(0);
    expect(await ledger(t)).toEqual({ rows: [], sellerTotal: 0 });
  });

  it("shows the commission once to the seller and in the admin totals", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t, { feeRow: false });
    await setSetting(t, "seller_commission_pct", 10);
    await confirm(t, paymentId);

    const fees = await as(t, SELLER).query(api.admin.getLotFeesForUser, {
      lotId,
    });
    const stats = await as(t, ADMIN).query(api.admin.getFeeStats, {});

    expect(fees.sellerFees).toEqual([
      {
        feeName: "Seller Commission",
        feeType: "percentage",
        rate: 0.1,
        calculatedAmount: 5200,
      },
    ]);
    expect(stats.sellerFeesTotal).toBe(5200);
    expect(stats.feeBreakdown).toEqual([
      { feeName: "Seller Commission", totalAmount: 5200, count: 1 },
    ]);
  });
});

describe("fee lines by role", () => {
  const feesFor = (t: Ctx, userId: string, lotId: Id<"lots">) =>
    as(t, userId).query(api.admin.getLotFeesForUser, { lotId });

  it("gives each party only its own side of a settled lot", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("lotFees", {
        lotId,
        source: "auction",
        feeName: "Buyer premium",
        appliedTo: "buyer",
        feeType: "percentage",
        rate: 0.12,
        salePrice: 52_000,
        calculatedAmount: 6240,
        createdAt: 1,
      });
    });

    const buyer = await feesFor(t, BUYER, lotId);
    const seller = await feesFor(t, SELLER, lotId);

    expect(buyer.sellerFees).toEqual([]);
    expect(buyer.buyerFees.map((fee) => fee.calculatedAmount)).toEqual([6240]);
    expect(seller.buyerFees).toEqual([]);
    expect(seller.sellerFees.map((fee) => fee.calculatedAmount)).toEqual([
      4160,
    ]);
  });

  it("gives each party only its own side of a live estimate", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t, { feeRow: false });
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        resolvedBuyerPremiumPct: 0.12,
        resolvedSellerCommissionPct: 0.08,
      });
    });

    const buyer = await feesFor(t, BUYER, lotId);
    const seller = await feesFor(t, SELLER, lotId);

    expect(buyer.sellerFees).toEqual([]);
    expect(buyer.buyerFees.map((fee) => fee.calculatedAmount)).toEqual([6240]);
    expect(seller.buyerFees).toEqual([]);
    expect(seller.sellerFees.map((fee) => fee.calculatedAmount)).toEqual([
      4160,
    ]);
  });
});

describe("seller sale details and payouts", () => {
  it("shows the live breakdown while the buyer has not paid", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t);
    await t.run(async (ctx) => {
      const auctionId = (await ctx.db.get("lots", lotId))?.auctionId;
      if (!auctionId) throw new Error("The lot is missing its sale.");
      await ctx.db.patch("auctions", auctionId, {
        title: "Showroom stock: fixed-price tractors and implements",
        seedId: "wbt:auction:listings",
      });
    });
    const details = await as(t, SELLER).query(
      api.sellerSales.getMySaleDetails,
      { lotId }
    );
    expect(details?.payout).toEqual({
      salePrice: 52_000,
      commission: 4160,
      commissionRate: 0.08,
      vatRatePct: 15,
      vat: 624,
      payout: 47_216,
    });
    expect(details?.payoutStatus).toEqual({
      kind: "waiting_payment",
      payoutDays: 7,
    });
    expect(details?.buyerPayment.status).toBe("awaiting");
    expect(details?.collection).toEqual({ canRecord: false });
    expect(details?.auctionTitle).toBe("Showroom stock auction");
    expect(details?.photo).toBe("https://img.test/jd.jpg");
    // Never the buyer, the payment reference or the address.
    const text = JSON.stringify(details);
    expect(text).not.toContain(BUYER);
    expect(text).not.toContain("AB-1042");
    expect(text).not.toContain("secret-ciphertext");
  });

  it("is only for the lot's seller and only for sold lots", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t);
    expect(
      await as(t, OTHER).query(api.sellerSales.getMySaleDetails, { lotId })
    ).toBeNull();
    expect(
      await t.query(api.sellerSales.getMySaleDetails, { lotId })
    ).toBeNull();
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { status: "unsold" });
    });
    expect(
      await as(t, SELLER).query(api.sellerSales.getMySaleDetails, { lotId })
    ).toBeNull();
  });

  it("marks older sales with no payment record as untracked, using the commission setting", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t, { feeRow: false, payment: false });
    await setSetting(t, "seller_commission_pct", 10);
    const details = await as(t, SELLER).query(
      api.sellerSales.getMySaleDetails,
      { lotId }
    );
    expect(details?.payoutStatus).toEqual({ kind: "untracked" });
    expect(details?.buyerPayment).toEqual({ status: "none" });
    expect(details?.payout).toMatchObject({
      commission: 5200,
      commissionRate: 0.1,
      vat: 780,
      payout: 46_020,
    });
  });

  it("derives the due date for a payment confirmed before payouts were recorded", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t);
    const confirmedAt = Date.now() - 10 * DAY;
    await t.run(async (ctx) => {
      if (paymentId) {
        await ctx.db.patch("lotPayments", paymentId, {
          status: "confirmed",
          confirmedAt,
        });
      }
    });
    const details = await as(t, SELLER).query(
      api.sellerSales.getMySaleDetails,
      { lotId }
    );
    expect(details?.payoutStatus).toEqual({
      kind: "pending",
      dueAt: confirmedAt + 7 * DAY,
    });
    expect(details?.buyerPayment.status).toBe("confirmed");
    expect(details?.collection.canRecord).toBe(true);
  });

  it("keeps a confirmed payment with no confirmation date untracked", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t);
    await t.run(async (ctx) => {
      if (paymentId) {
        await ctx.db.patch("lotPayments", paymentId, { status: "confirmed" });
      }
    });
    const details = await as(t, SELLER).query(
      api.sellerSales.getMySaleDetails,
      { lotId }
    );
    expect(details?.payoutStatus).toEqual({ kind: "untracked" });
  });

  it("creates the payout with its due date when an admin confirms the payment", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t);
    if (!paymentId) throw new Error("no payment");
    const before = Date.now();
    await as(t, ADMIN).mutation(api.admin.lotPayments.confirmLotPayment, {
      paymentId,
    });
    const payout = await t.run(
      async (ctx) =>
        await ctx.db
          .query("sellerPayouts")
          .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
          .unique()
    );
    expect(payout).toMatchObject({
      sellerId: SELLER,
      paymentId,
      payout: 47_216,
      status: "pending",
    });
    expect(payout?.dueAt).toBe((payout?.confirmedAt ?? 0) + 7 * DAY);
    expect(payout?.confirmedAt).toBeGreaterThanOrEqual(before);

    // Later setting changes leave the snapshot alone.
    await setSetting(t, "vat_rate_pct", 20);
    const details = await as(t, SELLER).query(
      api.sellerSales.getMySaleDetails,
      { lotId }
    );
    expect(details?.payout.vat).toBe(624);
    expect(details?.payoutStatus).toEqual({
      kind: "pending",
      dueAt: payout?.dueAt,
    });
    expect(details?.buyerPayment.status).toBe("confirmed");
    expect(details?.collection.canRecord).toBe(true);
  });

  it("uses the payout days setting at confirmation and is idempotent", async () => {
    const t = makeContext();
    const { paymentId } = await seedSale(t);
    await setSetting(t, "seller_payout_days", 3);
    const [first, second] = await t.run(async (ctx) => {
      const payment = paymentId
        ? await ctx.db.get("lotPayments", paymentId)
        : null;
      if (!payment) throw new Error("no payment");
      const a = await createSellerPayout(ctx, payment, 1000);
      const b = await createSellerPayout(ctx, payment, 9999);
      return [a, b];
    });
    expect(first?.dueAt).toBe(1000 + 3 * DAY);
    expect(second?._id).toBe(first?._id);
    expect(second?.dueAt).toBe(1000 + 3 * DAY);
  });

  it("returns null when the lot is gone", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t);
    const result = await t.run(async (ctx) => {
      const payment = paymentId
        ? await ctx.db.get("lotPayments", paymentId)
        : null;
      if (!payment) throw new Error("no payment");
      await ctx.db.delete("lots", lotId);
      return await createSellerPayout(ctx, payment, 1000);
    });
    expect(result).toBeNull();
  });

  it("creates the payout when the deposit covers the whole payment", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t);
    await t.run(async (ctx) => {
      if (!paymentId) throw new Error("no payment");
      await ctx.db.patch("lotPayments", paymentId, {
        total: 4000,
        amountDue: 4000,
      });
      await ctx.db.insert("registrationDeposits", {
        userId: BUYER,
        reference: "AB-DEP01",
        status: "received",
        amount: 5000,
        receivedAmount: 5000,
        createdAt: 1,
        updatedAt: 1,
      });
      await applyDepositCredit(ctx, BUYER, 5000);
    });
    const payout = await t.run(
      async (ctx) =>
        await ctx.db
          .query("sellerPayouts")
          .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
          .unique()
    );
    expect(payout?.confirmedAt).toBe(5000);
    expect(payout?.dueAt).toBe(5000 + 7 * DAY);
  });

  it("names the commission rate only for a single percentage fee", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t);
    const result = await t.run(async (ctx) => {
      await ctx.db.insert("lotFees", {
        lotId,
        source: "fee_row",
        feeName: "Admin fee",
        appliedTo: "seller",
        feeType: "fixed",
        rate: 500,
        salePrice: 52_000,
        calculatedAmount: 500,
        createdAt: 1,
      });
      await ctx.db.insert("lotFees", {
        lotId,
        source: "auction",
        feeName: "Buyer premium",
        appliedTo: "buyer",
        feeType: "percentage",
        rate: 0.12,
        salePrice: 52_000,
        calculatedAmount: 6240,
        createdAt: 1,
      });
      return {
        commission: await sellerCommissionFor(ctx, { _id: lotId }, 52_000),
        breakdown: await livePayoutBreakdown(ctx, { _id: lotId }, 52_000),
      };
    });
    expect(result.commission).toEqual({ commission: 4660, source: "ledger" });
    expect(result.breakdown).toEqual({
      salePrice: 52_000,
      commission: 4660,
      vatRatePct: 15,
      vat: 699,
      payout: 46_641,
    });
  });

  it("uses the lot's commission snapshot when the ledger has no seller rows", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t, { feeRow: false });
    await setSetting(t, "seller_commission_pct", 10);
    const result = await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { resolvedSellerCommissionPct: 0.06 });
      return await sellerCommissionFor(ctx, { _id: lotId }, 52_000);
    });
    expect(result).toEqual({
      commission: 3120,
      commissionRate: 0.06,
      source: "snapshot",
    });
  });

  it("adds the snapshot to fixed seller fees, as the fee breakdown does", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t, { feeRow: false });
    const result = await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { resolvedSellerCommissionPct: 0.06 });
      await ctx.db.insert("lotFees", {
        lotId,
        source: "auction",
        feeName: "Listing fee",
        appliedTo: "seller",
        feeType: "fixed",
        rate: 500,
        salePrice: 52_000,
        calculatedAmount: 500,
        createdAt: 1,
      });
      return await sellerCommissionFor(ctx, { _id: lotId }, 52_000);
    });
    expect(result).toEqual({ commission: 3620, source: "snapshot" });
  });

  it("finds the seller rows however many buyer rows the lot has", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t, { feeRow: false });
    const result = await t.run(async (ctx) => {
      for (let i = 0; i < 60; i += 1) {
        await ctx.db.insert("lotFees", {
          lotId,
          source: "auction",
          feeName: `Buyer fee ${String(i)}`,
          appliedTo: "buyer",
          feeType: "fixed",
          rate: 10,
          salePrice: 52_000,
          calculatedAmount: 10,
          createdAt: i,
        });
      }
      await ctx.db.insert("lotFees", {
        lotId,
        source: "auction",
        feeName: "Seller commission",
        appliedTo: "seller",
        feeType: "percentage",
        rate: 0.07,
        salePrice: 52_000,
        calculatedAmount: 3640,
        createdAt: 100,
      });
      return await sellerCommissionFor(ctx, { _id: lotId }, 52_000);
    });
    expect(result).toEqual({
      commission: 3640,
      commissionRate: 0.07,
      source: "ledger",
    });
  });

  it("prefers the ledger's seller rows over the snapshot and the setting", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t);
    await setSetting(t, "seller_commission_pct", 10);
    const result = await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { resolvedSellerCommissionPct: 0.06 });
      return await sellerCommissionFor(ctx, { _id: lotId }, 52_000);
    });
    expect(result).toEqual({
      commission: 4160,
      commissionRate: 0.08,
      source: "ledger",
    });
  });

  it("falls back to the commission setting with no ledger rows and no snapshot", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t, { feeRow: false });
    await setSetting(t, "seller_commission_pct", 10);
    const result = await t.run(
      async (ctx) => await sellerCommissionFor(ctx, { _id: lotId }, 52_000)
    );
    expect(result).toEqual({
      commission: 5200,
      commissionRate: 0.1,
      source: "setting",
    });
  });

  it("lets the seller record the collection date only after confirmation", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t);
    if (!paymentId) throw new Error("no payment");
    const at = Date.now() + 2 * DAY;
    await expect(
      as(t, SELLER).mutation(api.sellerSales.setCollectionDate, {
        lotId,
        collectionAt: at,
      })
    ).rejects.toThrow(/once the buyer's payment is confirmed/);

    await as(t, ADMIN).mutation(api.admin.lotPayments.confirmLotPayment, {
      paymentId,
    });
    await expect(
      as(t, OTHER).mutation(api.sellerSales.setCollectionDate, {
        lotId,
        collectionAt: at,
      })
    ).rejects.toThrow(/Lot not found/);
    await expect(
      t.mutation(api.sellerSales.setCollectionDate, { lotId, collectionAt: at })
    ).rejects.toThrow(/Not authenticated/);
    await expect(
      as(t, SELLER).mutation(api.sellerSales.setCollectionDate, {
        lotId,
        collectionAt: Date.now() + 200 * DAY,
      })
    ).rejects.toThrow(/next 90 days/);
    await expect(
      as(t, SELLER).mutation(api.sellerSales.setCollectionDate, {
        lotId,
        collectionAt: Date.now() - 5 * DAY,
      })
    ).rejects.toThrow(/next 90 days/);

    await as(t, SELLER).mutation(api.sellerSales.setCollectionDate, {
      lotId,
      collectionAt: at,
    });
    const details = await as(t, SELLER).query(
      api.sellerSales.getMySaleDetails,
      { lotId }
    );
    expect(details?.collection).toEqual({ at, canRecord: true });
    const list = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "closed",
      limit: 5,
    });
    expect(list.rows[0]?.payment).toEqual({
      status: "confirmed",
      collectionAt: at,
    });
  });

  it("refuses a collection date on an unsold lot", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { status: "unsold" });
    });
    await expect(
      as(t, SELLER).mutation(api.sellerSales.setCollectionDate, {
        lotId,
        collectionAt: Date.now(),
      })
    ).rejects.toThrow(/Lot not found/);
  });

  it("lets an admin mark the payout paid once, with a date and reference", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t);
    if (!paymentId) throw new Error("no payment");
    const paidOn = sastDateKey(Date.now());

    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn,
        reference: "EFT 123",
      })
    ).rejects.toThrow(/Confirm the buyer's payment first/);

    await as(t, ADMIN).mutation(api.admin.lotPayments.confirmLotPayment, {
      paymentId,
    });
    await expect(
      as(t, SELLER).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn,
        reference: "EFT 123",
      })
    ).rejects.toThrow();
    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn,
        reference: "   ",
      })
    ).rejects.toThrow(/transfer reference/);
    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn: sastDateKey(Date.now() + 5 * DAY),
        reference: "EFT 123",
      })
    ).rejects.toThrow(/can't be in the future/);

    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidOn,
      reference: " EFT 123 ",
    });
    const details = await as(t, SELLER).query(
      api.sellerSales.getMySaleDetails,
      { lotId }
    );
    expect(details?.payoutStatus).toEqual({
      kind: "paid",
      paidAt: expect.any(Number),
      reference: "EFT 123",
    });
    if (details?.payoutStatus.kind !== "paid") throw new Error("not paid");
    expect(sastDateKey(details.payoutStatus.paidAt)).toBe(paidOn);
    const [notice, audit] = await t.run(async (ctx) => {
      const notices: Doc<"notifications">[] = await ctx.db
        .query("notifications")
        .collect();
      const audits: Doc<"auditLogs">[] = await ctx.db
        .query("auditLogs")
        .collect();
      return [
        notices.find(
          (n) => n.recipientId === SELLER && n.kind === "payoutPaid"
        ),
        audits.find((a) => a.action === "SELLER_PAYOUT_PAID"),
      ];
    });
    expect(notice?.title).toBe("Payout paid");
    expect(notice?.message).toContain("EFT 123");
    expect(notice?.link).toBe(`/dashboard/listings/${lotId}/sale`);
    expect(audit?.targetId).toBe(lotId);

    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn,
        reference: "EFT 124",
      })
    ).rejects.toThrow(/already marked paid/);
  });

  it("marks a sale confirmed before payouts existed paid, creating its record", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t);
    const confirmedAt = Date.now() - 10 * DAY;
    await t.run(async (ctx) => {
      if (paymentId) {
        await ctx.db.patch("lotPayments", paymentId, {
          status: "confirmed",
          confirmedAt,
        });
      }
    });
    const paidOn = sastDateKey(Date.now() - DAY);
    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidOn,
      reference: "EFT 900",
    });
    const [rows, audit] = await t.run(async (ctx) => {
      const payouts: Doc<"sellerPayouts">[] = await ctx.db
        .query("sellerPayouts")
        .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
        .collect();
      const audits: Doc<"auditLogs">[] = await ctx.db
        .query("auditLogs")
        .collect();
      return [payouts, audits.find((a) => a.action === "SELLER_PAYOUT_PAID")];
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      paymentId,
      confirmedAt,
      dueAt: confirmedAt + 7 * DAY,
      payout: 47_216,
      status: "paid",
      paidAt: paidAtForDate(paidOn, confirmedAt, Date.now()),
      paidReference: "EFT 900",
    });
    expect(audit?.details).toContain("record created from the confirmation");
    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn,
        reference: "EFT 901",
      })
    ).rejects.toThrow(/already marked paid/);
  });

  it("backfills payouts for confirmed payments in batches, once", async () => {
    const t = makeContext();
    const first = await seedSale(t);
    const confirmedAt = Date.now() - 10 * DAY;
    const second = await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", first.lotId);
      if (!lot || !first.paymentId) throw new Error("no seed");
      const lotFields = withoutSystemFields(lot);
      const lotId = await ctx.db.insert("lots", { ...lotFields, lotNumber: 5 });
      const payment = await ctx.db.get("lotPayments", first.paymentId);
      if (!payment) throw new Error("no payment");
      const paymentFields = withoutSystemFields(payment);
      const paymentId = await ctx.db.insert("lotPayments", {
        ...paymentFields,
        lotId,
        reference: "AB-1043",
      });
      for (const id of [first.paymentId, paymentId]) {
        await ctx.db.patch("lotPayments", id, {
          status: "confirmed",
          confirmedAt,
        });
      }
      // A confirmed payment with no date stays untracked.
      const thirdLot = await ctx.db.insert("lots", {
        ...lotFields,
        lotNumber: 6,
      });
      await ctx.db.insert("lotPayments", {
        ...paymentFields,
        lotId: thirdLot,
        reference: "AB-1044",
        status: "confirmed",
      });
      return { lotId, paymentId };
    });

    const page1 = await t.mutation(
      internal.sellerPayouts.backfillLegacyPayouts,
      { batchSize: 2 }
    );
    expect(page1.done).toBe(false);
    const page2 = await t.mutation(
      internal.sellerPayouts.backfillLegacyPayouts,
      { cursor: page1.cursor, batchSize: 2 }
    );
    expect(page2.done).toBe(true);
    expect(page1.created + page2.created).toBe(2);
    expect(page1.skipped + page2.skipped).toBe(1);

    const again = await t.mutation(
      internal.sellerPayouts.backfillLegacyPayouts,
      {}
    );
    expect(again).toMatchObject({ created: 0, done: true });

    const payouts = await t.run(
      async (ctx) => await ctx.db.query("sellerPayouts").collect()
    );
    expect(payouts.map((p) => p.lotId).sort()).toEqual(
      [first.lotId, second.lotId].sort()
    );
    expect(payouts.every((p) => p.dueAt === confirmedAt + 7 * DAY)).toBe(true);
  });

  it("refuses a paid date before the buyer's payment was confirmed", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seedSale(t);
    if (!paymentId) throw new Error("no payment");
    await as(t, ADMIN).mutation(api.admin.lotPayments.confirmLotPayment, {
      paymentId,
    });
    const confirmedAt = await t.run(async (ctx) => {
      const row = await ctx.db
        .query("sellerPayouts")
        .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
        .first();
      if (!row) throw new Error("no payout");
      return row.confirmedAt;
    });
    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn: sastDateKey(confirmedAt - DAY),
        reference: "EFT 1",
      })
    ).rejects.toThrow(/before the buyer paid/);
    // The day of the confirmation itself is fine.
    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidOn: sastDateKey(confirmedAt),
      reference: "EFT 1",
    });
  });
});
