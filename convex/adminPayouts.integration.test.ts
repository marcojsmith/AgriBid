/// <reference types="vite/client" />

/**
 * Admin → Finance → Payouts (ADR 0021, ADR 0023): the paginated due and paid
 * lists, the tab counts, admin-only access and the "Mark paid" write path.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { MAX_PAYOUT_REFERENCE_LENGTH } from "./constants";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const SELLER = "user_seller";
const BUYER = "user_buyer";
const ADMIN = "user_admin";
const OTHER_ADMIN = "user_admin_2";
const DAY = 24 * 60 * 60 * 1000;

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;
const as = (t: Ctx, subject: string) => t.withIdentity({ subject });
const page = (numItems: number, cursor: string | null = null) => ({
  numItems,
  cursor,
});

/**
 * Seeds the seller, buyer and two admins, plus one sale.
 *
 * @param t - Test context
 * @returns The auction id
 */
async function seedPeople(t: Ctx): Promise<Id<"auctions">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    for (const [userId, role, name] of [
      [SELLER, "seller", "We Buy Tractors"],
      [BUYER, "buyer", "Thandi N."],
      [ADMIN, "admin", "Marco S."],
      [OTHER_ADMIN, "admin", "Lerato M."],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        name,
        isVerified: true,
        idNumber: "secret-id-number",
        collectionAddress: "secret-collection-address",
        createdAt: now,
        updatedAt: now,
      });
    }
    return await ctx.db.insert("auctions", {
      title: "Tractor & TLB Clearance",
      status: "closed",
      startTime: now - 10 * DAY,
      endTime: now - 9 * DAY,
      createdBy: ADMIN,
      createdAt: now,
      updatedAt: now,
    });
  });
}

/**
 * Seeds a sold lot with its confirmed payment and a payout row.
 *
 * @param t - Test context
 * @param auctionId - The sale
 * @param options - The lot and payout
 * @param options.title - Lot title
 * @param options.lotNumber - Lot number
 * @param options.salePrice - Hammer price
 * @param options.confirmedAt - When the buyer's payment was confirmed
 * @param options.paid - Paid date, reference and admin, when paid
 * @param options.paid.at - Transfer date
 * @param options.paid.reference - Transfer reference
 * @param options.paid.by - Admin user id
 * @returns The lot id
 */
async function seedPayout(
  t: Ctx,
  auctionId: Id<"auctions">,
  options: {
    title: string;
    lotNumber: number;
    salePrice: number;
    confirmedAt: number;
    paid?: { at: number; reference: string; by: string };
  }
): Promise<Id<"lots">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const lotId = await ctx.db.insert("lots", {
      title: options.title,
      make: "John Deere",
      model: "1140",
      year: 1985,
      operatingHours: 9000,
      location: "Bethal",
      reservePrice: 1000,
      startingPrice: 1000,
      currentPrice: options.salePrice,
      minIncrement: 1000,
      sellerId: SELLER,
      winnerId: BUYER,
      status: "sold",
      auctionId,
      lotNumber: options.lotNumber,
      images: { front: "https://img.test/front.jpg", additional: [] },
      collectionAddress: "secret-ciphertext",
      createdAt: now,
    });
    const commission = Math.round(options.salePrice * 0.08);
    const vat = Math.round(commission * 0.15);
    const paymentId = await ctx.db.insert("lotPayments", {
      lotId,
      buyerId: BUYER,
      sellerId: SELLER,
      reference: `AB-${String(options.lotNumber)}`,
      bid: options.salePrice,
      premium: 0,
      vat: 0,
      total: options.salePrice,
      depositCredit: 0,
      amountDue: options.salePrice,
      status: "confirmed",
      payBy: options.confirmedAt,
      confirmedAt: options.confirmedAt,
      createdAt: options.confirmedAt,
      updatedAt: options.confirmedAt,
    });
    await ctx.db.insert("sellerPayouts", {
      lotId,
      paymentId,
      sellerId: SELLER,
      salePrice: options.salePrice,
      commission,
      commissionRate: 0.08,
      vatRatePct: 15,
      vat,
      payout: options.salePrice - commission - vat,
      status: options.paid ? "paid" : "pending",
      confirmedAt: options.confirmedAt,
      dueAt: options.confirmedAt + 7 * DAY,
      ...(options.paid && {
        paidAt: options.paid.at,
        paidReference: options.paid.reference,
        paidBy: options.paid.by,
      }),
      createdAt: options.confirmedAt,
      updatedAt: options.confirmedAt,
    });
    return lotId;
  });
}

describe("admin payouts list", () => {
  it("lists pending payouts oldest due first, with the snapshot amounts", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const now = Date.now();
    const later = await seedPayout(t, auctionId, {
      title: "Revaro T Rex 915 Loader",
      lotNumber: 2,
      salePrice: 118_000,
      confirmedAt: now - 2 * DAY,
    });
    const overdue = await seedPayout(t, auctionId, {
      title: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: now - 8 * DAY,
    });

    const result = await as(t, ADMIN).query(
      api.admin.sellerPayouts.listPayouts,
      { status: "pending", paginationOpts: page(10) }
    );
    expect(result.isDone).toBe(true);
    expect(result.page.map((row) => row.lotId)).toEqual([overdue, later]);
    expect(result.page[0]).toMatchObject({
      lotTitle: "John Deere 1140",
      lotNumber: 1,
      auctionTitle: "Tractor & TLB Clearance",
      sellerName: "We Buy Tractors",
      photo: "https://img.test/front.jpg",
      salePrice: 52_000,
      commission: 4160,
      commissionRate: 0.08,
      vatRatePct: 15,
      vat: 624,
      payout: 47_216,
      status: "pending",
      confirmedAt: now - 8 * DAY,
      dueAt: now - DAY,
    });
    expect(result.page[0].paidAt).toBeUndefined();
  });

  it("never returns bank details, ID numbers or addresses", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    await seedPayout(t, auctionId, {
      title: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: Date.now() - DAY,
    });
    const result = await as(t, ADMIN).query(
      api.admin.sellerPayouts.listPayouts,
      { status: "pending", paginationOpts: page(10) }
    );
    const text = JSON.stringify(result);
    expect(text).not.toContain("secret");
    expect(Object.keys(result.page[0])).not.toEqual(
      expect.arrayContaining(["sellerId", "collectionAddress", "idNumber"])
    );
  });

  it("lists paid payouts newest transfer first, with the admin who marked them", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const now = Date.now();
    const older = await seedPayout(t, auctionId, {
      title: "Older",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: now - 20 * DAY,
      paid: { at: now - 10 * DAY, reference: "EFT-1", by: ADMIN },
    });
    const newer = await seedPayout(t, auctionId, {
      title: "Newer",
      lotNumber: 2,
      salePrice: 60_000,
      confirmedAt: now - 15 * DAY,
      paid: { at: now - 2 * DAY, reference: "EFT-2", by: OTHER_ADMIN },
    });
    await seedPayout(t, auctionId, {
      title: "Still owed",
      lotNumber: 3,
      salePrice: 70_000,
      confirmedAt: now - DAY,
    });

    const result = await as(t, ADMIN).query(
      api.admin.sellerPayouts.listPayouts,
      { status: "paid", paginationOpts: page(10) }
    );
    expect(result.page.map((row) => row.lotId)).toEqual([newer, older]);
    expect(result.page[0]).toMatchObject({
      status: "paid",
      paidAt: now - 2 * DAY,
      paidReference: "EFT-2",
      paidByName: "Lerato M.",
    });
    expect(result.page[1].paidByName).toBe("Marco S.");
  });

  it("pages through the list with a cursor", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const now = Date.now();
    const ids: Id<"lots">[] = [];
    for (let i = 0; i < 3; i++) {
      ids.push(
        await seedPayout(t, auctionId, {
          title: `Lot ${String(i)}`,
          lotNumber: i + 1,
          salePrice: 10_000,
          confirmedAt: now - (10 - i) * DAY,
        })
      );
    }
    const first = await as(t, ADMIN).query(
      api.admin.sellerPayouts.listPayouts,
      { status: "pending", paginationOpts: page(2) }
    );
    expect(first.page.map((row) => row.lotId)).toEqual(ids.slice(0, 2));
    expect(first.isDone).toBe(false);
    const second = await as(t, ADMIN).query(
      api.admin.sellerPayouts.listPayouts,
      { status: "pending", paginationOpts: page(2, first.continueCursor) }
    );
    expect(second.page.map((row) => row.lotId)).toEqual(ids.slice(2));
    expect(second.isDone).toBe(true);
  });

  it("shows a payout whose lot is gone with a placeholder title", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedPayout(t, auctionId, {
      title: "Gone",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: Date.now() - DAY,
    });
    await t.run(async (ctx) => {
      await ctx.db.delete("lots", lotId);
    });
    const result = await as(t, ADMIN).query(
      api.admin.sellerPayouts.listPayouts,
      { status: "pending", paginationOpts: page(10) }
    );
    expect(result.page[0]).toMatchObject({
      lotTitle: "Unknown lot",
      photo: null,
      payout: 47_216,
    });
    expect(result.page[0].lotNumber).toBeUndefined();
    expect(result.page[0].auctionTitle).toBeUndefined();
  });

  it("counts due and paid payouts, capped, with the payout days setting", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const now = Date.now();
    await seedPayout(t, auctionId, {
      title: "A",
      lotNumber: 1,
      salePrice: 10_000,
      confirmedAt: now - DAY,
    });
    await seedPayout(t, auctionId, {
      title: "B",
      lotNumber: 2,
      salePrice: 10_000,
      confirmedAt: now - DAY,
    });
    await seedPayout(t, auctionId, {
      title: "C",
      lotNumber: 3,
      salePrice: 10_000,
      confirmedAt: now - 9 * DAY,
      paid: { at: now - DAY, reference: "EFT", by: ADMIN },
    });
    const summary = await as(t, ADMIN).query(
      api.admin.sellerPayouts.getPayoutSummary,
      {}
    );
    expect(summary).toEqual({
      pending: { count: 2, capped: false },
      paid: { count: 1, capped: false },
      payoutDays: 7,
    });
  });

  it("is admin only", async () => {
    const t = makeContext();
    const lotId = await seedPayout(t, await seedPeople(t), {
      title: "X",
      lotNumber: 9,
      salePrice: 10_000,
      confirmedAt: Date.now() - DAY,
    });
    await expect(
      as(t, SELLER).query(api.admin.sellerPayouts.listPayouts, {
        status: "pending",
        paginationOpts: page(10),
      })
    ).rejects.toThrow();
    await expect(
      t.query(api.admin.sellerPayouts.listPayouts, {
        status: "paid",
        paginationOpts: page(10),
      })
    ).rejects.toThrow();
    await expect(
      as(t, BUYER).query(api.admin.sellerPayouts.getPayoutSummary, {})
    ).rejects.toThrow();
    await expect(
      t.query(api.admin.sellerPayouts.getPayoutSummary, {})
    ).rejects.toThrow();
    await expect(
      as(t, SELLER).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidAt: Date.now(),
        reference: "EFT",
      })
    ).rejects.toThrow();
    await expect(
      t.mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidAt: Date.now(),
        reference: "EFT",
      })
    ).rejects.toThrow();
  });

  it("shows the seller the same amounts the admin sees", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedPayout(t, auctionId, {
      title: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: Date.now() - DAY,
    });
    const [admin, seller] = await Promise.all([
      as(t, ADMIN).query(api.admin.sellerPayouts.listPayouts, {
        status: "pending",
        paginationOpts: page(10),
      }),
      as(t, SELLER).query(api.sellerSales.getMySaleDetails, { lotId }),
    ]);
    const row = admin.page[0];
    expect(seller?.payout).toEqual({
      salePrice: row.salePrice,
      commission: row.commission,
      commissionRate: row.commissionRate,
      vatRatePct: row.vatRatePct,
      vat: row.vat,
      payout: row.payout,
    });
  });
});

describe("markPayoutPaid", () => {
  it("records the transfer, the admin and an audit entry, then lists it as paid", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedPayout(t, auctionId, {
      title: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: Date.now() - 3 * DAY,
    });
    const paidAt = Date.now() - DAY;
    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidAt,
      reference: "  AB-P1140-0212  ",
    });
    const [row, audits] = await t.run(async (ctx) => {
      const payout = await ctx.db
        .query("sellerPayouts")
        .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
        .first();
      const logs: Doc<"auditLogs">[] = await ctx.db
        .query("auditLogs")
        .collect();
      return [payout, logs];
    });
    expect(row).toMatchObject({
      status: "paid",
      paidAt,
      paidReference: "AB-P1140-0212",
      paidBy: ADMIN,
    });
    const audit = audits.find((a) => a.action === "SELLER_PAYOUT_PAID");
    expect(audit).toMatchObject({ adminId: ADMIN, targetId: lotId });
    expect(audit?.details).toContain("AB-P1140-0212");

    const summary = await as(t, ADMIN).query(
      api.admin.sellerPayouts.getPayoutSummary,
      {}
    );
    expect(summary.pending.count).toBe(0);
    expect(summary.paid.count).toBe(1);
  });

  it("refuses a reference longer than the limit, and accepts one at it", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedPayout(t, auctionId, {
      title: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: Date.now() - DAY,
    });
    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidAt: Date.now(),
        reference: "x".repeat(MAX_PAYOUT_REFERENCE_LENGTH + 1),
      })
    ).rejects.toThrow(/transfer reference/);
    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidAt: Date.now(),
      reference: ` ${"x".repeat(MAX_PAYOUT_REFERENCE_LENGTH)} `,
    });
  });

  it("refuses a future date, a date before confirmation and a second payment", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const confirmedAt = Date.now() - 2 * DAY;
    const lotId = await seedPayout(t, auctionId, {
      title: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt,
    });
    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidAt: Date.now() + 2 * DAY,
        reference: "EFT",
      })
    ).rejects.toThrow(/can't be in the future/);
    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidAt: confirmedAt - DAY,
        reference: "EFT",
      })
    ).rejects.toThrow(/before the buyer paid/);
    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidAt: Date.now(),
      reference: "EFT",
    });
    await expect(
      as(t, OTHER_ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidAt: Date.now(),
        reference: "EFT 2",
      })
    ).rejects.toThrow(/already marked paid/);
  });
});
