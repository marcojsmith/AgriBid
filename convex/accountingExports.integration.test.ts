/// <reference types="vite/client" />

/**
 * Admin accounting CSV exports (ADR 0046): admin only, audit-logged, filtered
 * by South African calendar days and paged so no row is dropped.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ADMIN,
  as,
  asRecords,
  BUYER,
  makeContext,
  parseCsv,
  PRIVATE_VALUES,
  sast,
  SELLER,
  seedFee,
  seedLot,
  seedPayment,
  seedPayout,
  seedPeople,
  type Ctx,
} from "./accounting.testHelpers";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { calculateAndRecordFees } from "./auctions/internal";
import { accountingReaders } from "./lib/accounting";
import { createLotPayment } from "./lib/lotPayments";
import { docsRead } from "./lib/readCounter.testHelpers";
import { createSellerPayout } from "./lib/sellerPayouts";

const KINDS = [
  ["exportFees", api.admin.accountingExports.exportFees],
  ["exportLotPayments", api.admin.accountingExports.exportLotPayments],
  ["exportDeposits", api.admin.accountingExports.exportDeposits],
  ["exportPayouts", api.admin.accountingExports.exportPayouts],
] as const;
type Export = (typeof KINDS)[number][1];
const [[, FEES], [, PAYMENTS], [, DEPOSITS], [, PAYOUTS]] = KINDS;

const DECEMBER = { from: "2026-12-01", to: "2026-12-31" };

/**
 * Reads every page of an export as the admin.
 *
 * @param t - Test context
 * @param ref - Which export
 * @param range - The dates
 * @param range.from - First day
 * @param range.to - Last day
 * @param pageSize - Rows a page
 * @returns The joined CSV, its records and the page count
 */
async function exportAll(
  t: Ctx,
  ref: Export,
  range: { from: string; to: string } = DECEMBER,
  pageSize?: number
) {
  let cursor: string | null = null;
  let csv = "";
  let pages = 0;
  let rowCount = 0;
  for (;;) {
    const page: {
      csv: string;
      rowCount: number;
      isDone: boolean;
      continueCursor: string;
    } = await as(t, ADMIN).mutation(ref, {
      ...range,
      cursor,
      ...(pageSize !== undefined && { pageSize }),
    });
    csv += page.csv;
    rowCount += page.rowCount;
    pages++;
    if (page.isDone) break;
    cursor = page.continueCursor;
  }
  return { csv, records: asRecords(parseCsv(csv)), pages, rowCount };
}

/**
 * Seeds one row of each export's table, all raised at `createdAt`.
 *
 * @param t - Test context
 * @param auctionId - The sale
 * @param createdAt - When the rows were raised
 * @param tag - Tells the rows apart (used in references)
 */
async function seedOneOfEach(
  t: Ctx,
  auctionId: Id<"auctions">,
  createdAt: number,
  tag: string
): Promise<void> {
  const lotId = await seedLot(t, auctionId, { title: tag });
  await seedFee(t, lotId, { createdAt, feeName: tag });
  const paymentId = await seedPayment(t, lotId, {
    createdAt,
    reference: tag,
  });
  await seedPayout(t, lotId, paymentId, { createdAt });
  await t.run(async (ctx) => {
    await ctx.db.insert("registrationDeposits", {
      userId: `user_${tag}`,
      reference: tag,
      status: "awaiting",
      amount: 5_000,
      createdAt,
      updatedAt: createdAt,
    });
  });
}

describe("accounting exports: access and input", () => {
  it.each(KINDS)("%s is for admins only", async (_name, ref) => {
    const t = makeContext();
    await seedPeople(t);
    const args = { ...DECEMBER, cursor: null };
    await expect(t.mutation(ref, args)).rejects.toThrow("Not authenticated");
    for (const user of [BUYER, SELLER]) {
      await expect(as(t, user).mutation(ref, args)).rejects.toThrow(
        "Not authorized"
      );
    }
    const logs = await t.run((ctx) => ctx.db.query("auditLogs").collect());
    expect(logs).toHaveLength(0);
  });

  it.each([
    [{ from: "2026-02-30", to: "2026-03-01" }, "valid dates"],
    [{ from: "01/12/2026", to: "2026-12-31" }, "valid dates"],
    [{ from: "2026-12-02", to: "2026-12-01" }, "before the first"],
  ])("refuses the range %j", async (range, message) => {
    const t = makeContext();
    await seedPeople(t);
    await expect(
      as(t, ADMIN).mutation(api.admin.accountingExports.exportFees, {
        ...range,
        cursor: null,
      })
    ).rejects.toThrow(message);
  });

  it.each(KINDS)(
    "%s writes an audit entry for every page",
    async (_name, ref) => {
      const t = makeContext();
      const auctionId = await seedPeople(t);
      for (const tag of ["A", "B", "C"]) {
        await seedOneOfEach(t, auctionId, sast("2026-12-10T09:00:00"), tag);
      }
      const { pages } = await exportAll(t, ref, DECEMBER, 2);
      const logs = await t.run((ctx) => ctx.db.query("auditLogs").collect());
      expect(logs).toHaveLength(pages);
      expect(logs[0]).toMatchObject({
        adminId: ADMIN,
        action: "ACCOUNTING_EXPORT",
        targetType: "accounting_export",
        targetCount: 2,
      });
      expect(logs[0]?.details).toContain("2026-12-01 to 2026-12-31");
    }
  );
});

describe("accounting exports: range and paging", () => {
  it.each(KINDS)(
    "%s includes whole South African days at both ends",
    async (_name, ref) => {
      const t = makeContext();
      const auctionId = await seedPeople(t);
      await seedOneOfEach(
        t,
        auctionId,
        sast("2026-11-30T23:59:59.999"),
        "OUT1"
      );
      await seedOneOfEach(t, auctionId, sast("2026-12-01T00:00:00.000"), "IN1");
      await seedOneOfEach(t, auctionId, sast("2026-12-31T23:59:59.999"), "IN2");
      await seedOneOfEach(
        t,
        auctionId,
        sast("2027-01-01T00:00:00.000"),
        "OUT2"
      );

      const { csv, rowCount } = await exportAll(t, ref);
      expect(rowCount).toBe(2);
      expect(csv).toContain("IN1");
      expect(csv).toContain("IN2");
      expect(csv).not.toContain("OUT");

      const oneDay = await exportAll(t, ref, {
        from: "2026-12-01",
        to: "2026-12-01",
      });
      expect(oneDay.rowCount).toBe(1);
    }
  );

  it.each(KINDS)("%s returns every row across pages", async (_name, ref) => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const tags = ["R1", "R2", "R3", "R4", "R5"];
    for (const [i, tag] of tags.entries()) {
      await seedOneOfEach(
        t,
        auctionId,
        sast(`2026-12-0${String(i + 1)}T09:00:00`),
        tag
      );
    }
    const whole = await exportAll(t, ref);
    const paged = await exportAll(t, ref, DECEMBER, 2);
    expect(paged.pages).toBeGreaterThanOrEqual(3);
    expect(paged.rowCount).toBe(5);
    // One byte order mark and one header, whatever the page size.
    expect(paged.csv).toBe(whole.csv);
    expect(whole.csv.startsWith("\uFEFF")).toBe(true);
    expect(whole.records).toHaveLength(5);
  });

  it("keeps a page within its limit whatever size is asked for", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedLot(t, auctionId);
    for (let i = 0; i < 205; i++) await seedFee(t, lotId);
    const first = await as(t, ADMIN).mutation(
      api.admin.accountingExports.exportFees,
      { ...DECEMBER, cursor: null, pageSize: 100_000 }
    );
    expect(first.rowCount).toBe(200);
    expect(first.isDone).toBe(false);
    expect((await exportAll(t, FEES)).rowCount).toBe(205);
  });

  it.each(KINDS)(
    "%s gives a header when there are no rows",
    async (_name, ref) => {
      const t = makeContext();
      await seedPeople(t);
      const { csv, rowCount } = await exportAll(t, ref);
      expect(rowCount).toBe(0);
      expect(parseCsv(csv)).toHaveLength(1);
    }
  );
});

describe("accounting exports: columns", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(sast("2026-12-20T08:00:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists fee rows with the party, status and references of their side", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedLot(t, auctionId);
    await seedFee(t, lotId);
    await seedFee(t, lotId, {
      appliedTo: "seller",
      feeName: "Auction Seller Commission",
      rate: 0.08,
      calculatedAmount: 8_000,
    });
    const paymentId = await seedPayment(t, lotId);
    await seedPayout(t, lotId, paymentId, {
      status: "paid",
      paidAt: sast("2026-12-03T12:00:00"),
      paidReference: "EFT 991",
    });

    const { records } = await exportAll(t, FEES);
    const shared = {
      "Date (SAST)": "2026-12-01 12:00",
      "Recorded at (SAST)": "2026-12-20 08:00",
      "Demo sale": "no",
      "Sale price": "100000.00",
      "Payment reference": "AB-PAY01",
      "Lot number": "7",
      "Lot title": "Kubota M110",
      Sale: "Spring Clearance",
    };
    expect(records).toEqual([
      {
        ...shared,
        Fee: "Auction Buyer Premium",
        "Charged to": "buyer",
        "Amount (excl VAT)": "5000.00",
        Status: "confirmed",
        "Payout reference": "",
        Party: "Thandi N.",
        "Party user id": BUYER,
      },
      {
        ...shared,
        Fee: "Auction Seller Commission",
        "Charged to": "seller",
        "Amount (excl VAT)": "8000.00",
        Status: "paid",
        "Payout reference": "EFT 991",
        Party: "Highveld Implements",
        "Party user id": SELLER,
      },
    ]);
  });

  it("keeps a fee row whose sale has no payment or whose lot is gone", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const unpaid = await seedLot(t, auctionId, { winnerId: "mock-bidder-1" });
    await seedFee(t, unpaid);
    const gone = await seedLot(t, auctionId);
    await seedFee(t, gone, { appliedTo: "seller" });
    await t.run((ctx) => ctx.db.delete("lots", gone));

    const { records } = await exportAll(t, FEES);
    expect(records[1]?.["Demo sale"]).toBe("no");
    expect(records[0]).toMatchObject({
      "Demo sale": "yes",
      Status: "no payment record",
      Party: "Unknown User",
      "Party user id": "mock-bidder-1",
      "Payment reference": "",
    });
    expect(records[1]).toMatchObject({
      Status: "no payout record",
      "Lot title": "Unknown lot",
      "Lot number": "",
      Sale: "",
      "Party user id": "",
    });
  });

  it("lists payments with their stored amounts and dates", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedLot(t, auctionId);
    await seedPayment(t, lotId, {
      depositCredit: 5_000,
      amountDue: 100_750,
      paidClaimedAt: sast("2026-12-01T15:30:00"),
    });
    const { records } = await exportAll(t, PAYMENTS);
    expect(records).toEqual([
      {
        "Date (SAST)": "2026-12-01 12:00",
        "Pay by": "2026-12-05 23:59",
        "Buyer said paid": "2026-12-01 15:30",
        Confirmed: "2026-12-02 12:00",
        Status: "confirmed",
        "Payment reference": "AB-PAY01",
        "Lot number": "7",
        "Lot title": "Kubota M110",
        Sale: "Spring Clearance",
        Buyer: "Thandi N.",
        "Buyer user id": BUYER,
        "Hammer price": "100000.00",
        "Buyer fees (excl VAT)": "5000.00",
        VAT: "750.00",
        Total: "105750.00",
        "Deposit credit": "5000.00",
        "Amount due": "100750.00",
        "Demo sale": "no",
      },
    ]);
  });

  it("marks a payment made by a demo bidder", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedLot(t, auctionId, { winnerId: "mock-bidder-1" });
    await seedPayment(t, lotId, { buyerId: "mock-bidder-1" });
    const { records } = await exportAll(t, PAYMENTS);
    expect(records[0]?.["Demo sale"]).toBe("yes");
  });

  it("lists deposits, with the lot a deposit was credited to", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedLot(t, auctionId);
    await t.run(async (ctx) => {
      await ctx.db.insert("registrationDeposits", {
        userId: BUYER,
        reference: "AB-DEP01",
        status: "refunded",
        amount: 5_000,
        receivedAmount: 6_000,
        creditedAmount: 4_000,
        creditedLotId: lotId,
        refundedAmount: 2_000,
        paidClaimedAt: sast("2026-12-01T10:00:00"),
        receivedAt: sast("2026-12-02T10:00:00"),
        creditedAt: sast("2026-12-03T10:00:00"),
        refundRequestedAt: sast("2026-12-04T10:00:00"),
        refundedAt: sast("2026-12-05T10:00:00"),
        createdAt: sast("2026-12-01T09:00:00"),
        updatedAt: sast("2026-12-05T10:00:00"),
      });
    });
    const { records } = await exportAll(t, DEPOSITS);
    expect(records).toEqual([
      {
        "Date (SAST)": "2026-12-01 09:00",
        "Buyer said paid": "2026-12-01 10:00",
        Received: "2026-12-02 10:00",
        Credited: "2026-12-03 10:00",
        "Refund requested": "2026-12-04 10:00",
        Refunded: "2026-12-05 10:00",
        Status: "refunded",
        "Payment reference": "AB-DEP01",
        "Lot number": "7",
        "Lot title": "Kubota M110",
        Sale: "Spring Clearance",
        Buyer: "Thandi N.",
        "Buyer user id": BUYER,
        "Deposit amount": "5000.00",
        "Received amount": "6000.00",
        "Credited amount": "4000.00",
        "Refunded amount": "2000.00",
      },
    ]);
  });

  it("lists payouts with their stored amounts and references", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedLot(t, auctionId);
    const paymentId = await seedPayment(t, lotId);
    await seedPayout(t, lotId, paymentId, {
      status: "paid",
      paidAt: sast("2026-12-03T12:00:00"),
      paidReference: "EFT 991",
    });
    const { records } = await exportAll(t, PAYOUTS);
    expect(records).toEqual([
      {
        "Date (SAST)": "2026-12-02 12:00",
        "Recorded at (SAST)": "2026-12-20 08:00",
        Due: "2026-12-09 12:00",
        Paid: "2026-12-03 12:00",
        Status: "paid",
        "Payment reference": "AB-PAY01",
        "Payout reference": "EFT 991",
        "Lot number": "7",
        "Lot title": "Kubota M110",
        Sale: "Spring Clearance",
        Seller: "Highveld Implements",
        "Seller user id": SELLER,
        "Sale price": "100000.00",
        "Commission (excl VAT)": "8000.00",
        VAT: "1200.00",
        Payout: "90800.00",
      },
    ]);
  });

  it("shows when a back-dated payout and commission were recorded", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedLot(t, auctionId);
    const paymentId = await seedPayment(t, lotId);
    // Recorded in January for a December confirmation (a late payout record).
    vi.setSystemTime(sast("2027-01-15T10:00:00"));
    await t.run(async (ctx) => {
      await createSellerPayout(
        ctx,
        {
          _id: paymentId,
          lotId,
          sellerId: SELLER,
          bid: 100_000,
        },
        sast("2026-12-02T12:00:00")
      );
    });
    for (const ref of [FEES, PAYOUTS]) {
      const { records } = await exportAll(t, ref);
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({
        "Date (SAST)": "2026-12-02 12:00",
        "Recorded at (SAST)": "2027-01-15 10:00",
      });
    }
  });

  it("reads each lot's payment and payout once a page", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedLot(t, auctionId);
    const paymentId = await seedPayment(t, lotId);
    await seedPayout(t, lotId, paymentId);
    const docs = await docsRead(t, async (ctx) => {
      const read = accountingReaders(ctx);
      for (let i = 0; i < 3; i++) {
        await read.payment(lotId);
        await read.payout(lotId);
      }
    });
    expect(docs).toBe(2);
  });

  it.each(KINDS)("%s returns no personal details", async (_name, ref) => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    await seedOneOfEach(t, auctionId, sast("2026-12-10T09:00:00"), "A");
    await t.run(async (ctx) => {
      await ctx.db.insert("registrationDeposits", {
        userId: BUYER,
        reference: "AB-DEP02",
        status: "awaiting",
        amount: 5_000,
        createdAt: sast("2026-12-10T09:00:00"),
        updatedAt: 1,
      });
    });
    const { csv } = await exportAll(t, ref);
    for (const secret of PRIVATE_VALUES) expect(csv).not.toContain(secret);
  });

  it("neutralises formulas in seller and admin text", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedLot(t, auctionId, {
      title: '=HYPERLINK("http://evil.example","x")',
    });
    await seedFee(t, lotId, { feeName: "+Fee" });
    const paymentId = await seedPayment(t, lotId);
    await seedPayout(t, lotId, paymentId, {
      paidReference: "@ref",
      salePrice: 100,
      commission: 200,
      vat: 30,
      payout: -130,
    });
    const fees = await exportAll(t, FEES);
    expect(fees.records[0]?.Fee).toBe("'+Fee");
    expect(fees.records[0]?.["Lot title"]).toBe(
      '\'=HYPERLINK("http://evil.example","x")'
    );
    const payouts = await exportAll(t, PAYOUTS);
    expect(payouts.records[0]?.["Payout reference"]).toBe("'@ref");
    // A negative amount stays a number.
    expect(payouts.records[0]?.Payout).toBe("-130.00");
  });
});

describe("accounting exports: totals from real sales", () => {
  it("matches the ledger, payments and payouts to the cent", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("registrationDeposits", {
        userId: BUYER,
        reference: "AB-DEP03",
        status: "received",
        amount: 500,
        receivedAmount: 500,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });
    // Prices whose 5% and 8.25% shares fall on half cents and half rands.
    const prices = [1_001, 12_345, 100_010];
    for (const price of prices) {
      const lotId = await seedLot(t, auctionId, {
        currentPrice: price,
        resolvedBuyerPremiumPct: 0.05,
        premiumSource: "auction",
        resolvedSellerCommissionPct: 0.0825,
        settledAt: Date.now(),
      });
      const paymentId = await t.run(async (ctx) => {
        const lot = await ctx.db.get("lots", lotId);
        if (!lot) throw new Error("missing lot");
        await calculateAndRecordFees(ctx, lot, price);
        const payment = await createLotPayment(
          ctx,
          lot,
          BUYER,
          price,
          Date.now()
        );
        if (!payment) throw new Error("missing payment");
        return payment._id;
      });
      await as(t, ADMIN).mutation(api.admin.lotPayments.confirmLotPayment, {
        paymentId,
      });
    }
    const today = new Date(Date.now() + 2 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const range = { from: today, to: today };
    const cents = (values: (string | number | undefined)[]) =>
      values.reduce<number>((sum, v) => sum + Math.round(Number(v) * 100), 0);
    const stored = await t.run(async (ctx) => ({
      fees: await ctx.db.query("lotFees").collect(),
      payments: await ctx.db.query("lotPayments").collect(),
      payouts: await ctx.db.query("sellerPayouts").collect(),
    }));

    const fees = await exportAll(t, FEES, range, 2);
    const payments = await exportAll(t, PAYMENTS, range, 2);
    const payouts = await exportAll(t, PAYOUTS, range, 2);

    expect(fees.records).toHaveLength(6);
    expect(cents(fees.records.map((r) => r["Amount (excl VAT)"]))).toBe(
      cents(stored.fees.map((r) => r.calculatedAmount))
    );
    expect(cents(payments.records.map((r) => r.Total))).toBe(
      cents(stored.payments.map((r) => r.total))
    );
    expect(cents(payouts.records.map((r) => r.Payout))).toBe(
      cents(stored.payouts.map((r) => r.payout))
    );
    expect(cents(payouts.records.map((r) => r["Commission (excl VAT)"]))).toBe(
      cents(
        stored.fees
          .filter((r) => r.appliedTo === "seller")
          .map((r) => r.calculatedAmount)
      )
    );

    const check = await as(t, ADMIN).query(
      api.admin.reconciliation.checkReconciliation,
      { ...range, cursor: null }
    );
    expect(stored.payments.map((p) => p.depositCredit)).toContain(500);
    expect(check.lotsChecked).toBe(3);
    expect(check.issues).toEqual([]);
  });
});
