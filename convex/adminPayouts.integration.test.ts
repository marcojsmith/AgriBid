/// <reference types="vite/client" />

/**
 * Admin → Finance → Payouts (ADR 0021, ADR 0023): the paginated due and paid
 * lists, the tab counts, admin-only access and the "Mark paid" write path.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
      [SELLER, "seller", "Highveld Implements"],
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
      sellerName: "Highveld Implements",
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
        paidOn: "2026-12-01",
        reference: "EFT",
      })
    ).rejects.toThrow();
    await expect(
      t.mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn: "2026-12-01",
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

/** Tue 1 Dec 2026, 10:00 SAST: the fixed clock of the Mark paid tests. */
const CLOCK = Date.parse("2026-12-01T10:00:00+02:00");

/**
 * Seeds a sold lot at `salePrice` with one seller commission row in the fee
 * ledger and an awaiting payment, then confirms it as an admin, so the payout
 * row is written by the real code path.
 *
 * @param t - Test context
 * @param auctionId - The sale
 * @param salePrice - Hammer price
 * @param commission - The ledger's commission (to the cent)
 * @returns The lot id
 */
async function confirmSale(
  t: Ctx,
  auctionId: Id<"auctions">,
  salePrice: number,
  commission: number
): Promise<Id<"lots">> {
  const { lotId, paymentId } = await t.run(async (ctx) => {
    const now = Date.now();
    const lotId = await ctx.db.insert("lots", {
      title: "Small tractor",
      make: "Kubota",
      model: "B2410",
      year: 2010,
      operatingHours: 2000,
      location: "Bethal",
      reservePrice: 1000,
      startingPrice: 1000,
      currentPrice: salePrice,
      minIncrement: 100,
      sellerId: SELLER,
      winnerId: BUYER,
      status: "sold",
      auctionId,
      lotNumber: 7,
      images: { front: "https://img.test/k.jpg", additional: [] },
      createdAt: now,
    });
    await ctx.db.insert("lotFees", {
      lotId,
      source: "auction",
      feeName: "Seller commission",
      appliedTo: "seller",
      feeType: "percentage",
      rate: 0.08,
      salePrice,
      calculatedAmount: commission,
      createdAt: now,
    });
    const paymentId = await ctx.db.insert("lotPayments", {
      lotId,
      buyerId: BUYER,
      sellerId: SELLER,
      reference: "AB-7K3F2",
      bid: salePrice,
      premium: 0,
      vat: 0,
      total: salePrice,
      depositCredit: 0,
      amountDue: salePrice,
      status: "awaiting",
      payBy: now + DAY,
      createdAt: now,
      updatedAt: now,
    });
    return { lotId, paymentId };
  });
  await as(t, ADMIN).mutation(api.admin.lotPayments.confirmLotPayment, {
    paymentId,
  });
  return lotId;
}

/**
 * The stored payout row of a lot.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @returns The row
 */
async function payoutOf(t: Ctx, lotId: Id<"lots">) {
  return await t.run(
    async (ctx) =>
      await ctx.db
        .query("sellerPayouts")
        .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
        .first()
  );
}

describe("markPayoutPaid", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(CLOCK);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("records the transfer day, the admin and an audit entry, then lists it as paid", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedPayout(t, auctionId, {
      title: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: Date.now() - 3 * DAY,
    });
    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidOn: "2026-11-30",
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
      // Midday SAST on the chosen day.
      paidAt: Date.parse("2026-11-30T12:00:00+02:00"),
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
        paidOn: "2026-12-01",
        reference: "x".repeat(MAX_PAYOUT_REFERENCE_LENGTH + 1),
      })
    ).rejects.toThrow(/transfer reference/);
    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidOn: "2026-12-01",
      reference: ` ${"x".repeat(MAX_PAYOUT_REFERENCE_LENGTH)} `,
    });
  });

  it("refuses a malformed date, a future date, a date before confirmation and a second payment", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedPayout(t, auctionId, {
      title: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: Date.now() - 2 * DAY,
    });
    for (const paidOn of ["", "2026-02-31", "1 Dec 2026", "2026-12-1"]) {
      await expect(
        as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
          lotId,
          paidOn,
          reference: "EFT",
        })
      ).rejects.toThrow(/Choose the date/);
    }
    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn: "2026-12-02",
        reference: "EFT",
      })
    ).rejects.toThrow(/can't be in the future/);
    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn: "2026-11-28",
        reference: "EFT",
      })
    ).rejects.toThrow(/before the buyer paid/);
    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidOn: "2026-11-29",
      reference: "EFT",
    });
    await expect(
      as(t, OTHER_ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn: "2026-12-01",
        reference: "EFT 2",
      })
    ).rejects.toThrow(/already marked paid/);
  });

  it("at 23:30 SAST refuses tomorrow and keeps today, stored before now", async () => {
    // 21:30 UTC: the UTC date is still 1 Dec, SAST is late on 1 Dec.
    const lateEvening = Date.parse("2026-12-01T23:30:00+02:00");
    vi.setSystemTime(lateEvening);
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedPayout(t, auctionId, {
      title: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: lateEvening - 3 * DAY,
    });
    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn: "2026-12-02",
        reference: "EFT",
      })
    ).rejects.toThrow(/can't be in the future/);
    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidOn: "2026-12-01",
      reference: "EFT",
    });
    expect((await payoutOf(t, lotId))?.paidAt).toBe(
      Date.parse("2026-12-01T12:00:00+02:00")
    );
  });

  it("with a confirmation just after midnight SAST refuses the previous day", async () => {
    // 00:05 SAST on 1 Dec is 22:05 UTC on 30 Nov.
    const confirmedAt = Date.parse("2026-12-01T00:05:00+02:00");
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedPayout(t, auctionId, {
      title: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt,
    });
    await expect(
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn: "2026-11-30",
        reference: "EFT",
      })
    ).rejects.toThrow(/before the buyer paid/);
    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidOn: "2026-12-01",
      reference: "EFT",
    });
    // Midday has not come yet (10:00), so it is stored as now, still 1 Dec.
    expect((await payoutOf(t, lotId))?.paidAt).toBe(CLOCK);
  });

  it("snapshots the payout to the cent and tells the seller the cents", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await confirmSale(t, auctionId, 3_123, 249.84);
    expect(await payoutOf(t, lotId)).toMatchObject({
      salePrice: 3_123,
      commission: 249.84,
      vat: 37.48,
      payout: 2_835.68,
      status: "pending",
    });
    await as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
      lotId,
      paidOn: "2026-12-01",
      reference: "EFT 9",
    });
    const notices = await t.run(
      async (ctx) => await ctx.db.query("notifications").collect()
    );
    expect(notices.find((n) => n.title === "Payout paid")?.message).toContain(
      "R 2 835,68"
    );
  });

  it("lets only one of two simultaneous Mark paid calls through", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedPayout(t, auctionId, {
      title: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: Date.now() - DAY,
    });
    const results = await Promise.allSettled([
      as(t, ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn: "2026-12-01",
        reference: "EFT A",
      }),
      as(t, OTHER_ADMIN).mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn: "2026-12-01",
        reference: "EFT B",
      }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected"
    );
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0].reason)).toMatch(/already marked paid/);
    const [audits, notices] = await t.run(async (ctx) => {
      const logs: Doc<"auditLogs">[] = await ctx.db
        .query("auditLogs")
        .collect();
      const notes: Doc<"notifications">[] = await ctx.db
        .query("notifications")
        .collect();
      return [
        logs.filter((a) => a.action === "SELLER_PAYOUT_PAID"),
        notes.filter((n) => n.title === "Payout paid"),
      ];
    });
    expect(audits).toHaveLength(1);
    expect(notices).toHaveLength(1);
  });
});

describe("confirmed payments with no payout record", () => {
  /**
   * Seeds a sold lot with a confirmed payment and no payout row.
   *
   * @param t - Test context
   * @param auctionId - The sale
   * @param options - What to seed
   * @param options.lotNumber - Lot number
   * @param options.confirmedAt - The confirmation time, if recorded
   * @param options.status - The lot's status (default sold)
   * @returns The lot and payment ids
   */
  async function seedConfirmedOnly(
    t: Ctx,
    auctionId: Id<"auctions">,
    options: {
      lotNumber: number;
      confirmedAt?: number;
      status?: "sold" | "unsold";
    }
  ) {
    return await t.run(async (ctx) => {
      const now = Date.now();
      const lotId = await ctx.db.insert("lots", {
        title: `Legacy lot ${String(options.lotNumber)}`,
        make: "Ford",
        model: "5000",
        year: 1975,
        operatingHours: 9000,
        location: "Bethal",
        reservePrice: 1000,
        startingPrice: 1000,
        currentPrice: 20_000,
        minIncrement: 100,
        sellerId: SELLER,
        winnerId: BUYER,
        status: options.status ?? "sold",
        auctionId,
        lotNumber: options.lotNumber,
        images: { additional: [] },
        collectionAddress: "secret-ciphertext",
        createdAt: now,
      });
      const paymentId = await ctx.db.insert("lotPayments", {
        lotId,
        buyerId: BUYER,
        sellerId: SELLER,
        reference: `AB-L${String(options.lotNumber)}`,
        bid: 20_000,
        premium: 0,
        vat: 0,
        total: 20_000,
        depositCredit: 0,
        amountDue: 20_000,
        status: "confirmed",
        payBy: now,
        ...(options.confirmedAt !== undefined && {
          confirmedAt: options.confirmedAt,
        }),
        createdAt: now,
        updatedAt: now + options.lotNumber,
      });
      return { lotId, paymentId };
    });
  }

  it("lists each with its reason, read-only and without personal data", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    // Has a payout row: not listed.
    await seedPayout(t, auctionId, {
      title: "Fine",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: Date.now() - DAY,
    });
    const undated = await seedConfirmedOnly(t, auctionId, { lotNumber: 2 });
    const unrecorded = await seedConfirmedOnly(t, auctionId, {
      lotNumber: 3,
      confirmedAt: Date.now() - 2 * DAY,
    });
    const unsold = await seedConfirmedOnly(t, auctionId, {
      lotNumber: 4,
      confirmedAt: Date.now() - 2 * DAY,
      status: "unsold",
    });
    const gone = await seedConfirmedOnly(t, auctionId, {
      lotNumber: 5,
      confirmedAt: Date.now() - 2 * DAY,
    });
    await t.run(async (ctx) => {
      await ctx.db.delete("lots", gone.lotId);
    });

    const result = await as(t, ADMIN).query(
      api.admin.sellerPayouts.listPayoutIssues,
      {}
    );
    expect(result.capped).toBe(false);
    // Newest confirmation activity first.
    expect(
      result.issues.map((i) => [i.lotId, i.reason, i.paymentReference])
    ).toEqual([
      [gone.lotId, "lot_missing", "AB-L5"],
      [unsold.lotId, "lot_not_sold", "AB-L4"],
      [unrecorded.lotId, "not_recorded", "AB-L3"],
      [undated.lotId, "no_confirmation_date", "AB-L2"],
    ]);
    expect(result.issues[1]).toMatchObject({
      lotTitle: "Legacy lot 4",
      lotNumber: 4,
    });
    expect(result.issues[3].confirmedAt).toBeUndefined();
    const text = JSON.stringify(result);
    expect(text).not.toContain("secret");
    expect(text).not.toContain(BUYER);
    expect(text).not.toContain(SELLER);
  });

  it("is empty when every confirmed payment has its payout", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    await seedPayout(t, auctionId, {
      title: "Fine",
      lotNumber: 1,
      salePrice: 52_000,
      confirmedAt: Date.now() - DAY,
    });
    expect(
      await as(t, ADMIN).query(api.admin.sellerPayouts.listPayoutIssues, {})
    ).toEqual({ issues: [], capped: false });
  });

  it("is admin only", async () => {
    const t = makeContext();
    await seedPeople(t);
    await expect(
      as(t, SELLER).query(api.admin.sellerPayouts.listPayoutIssues, {})
    ).rejects.toThrow();
    await expect(
      t.query(api.admin.sellerPayouts.listPayoutIssues, {})
    ).rejects.toThrow();
  });
});
