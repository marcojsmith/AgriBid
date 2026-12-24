/// <reference types="vite/client" />

/**
 * The admin reconciliation check (ADR 0046): for the lots sold in a date
 * range, where the fee ledger, the payment and the payout disagree. It reports
 * only.
 */

import { describe, expect, it } from "vitest";

import {
  ADMIN,
  as,
  BUYER,
  makeContext,
  sast,
  SELLER,
  seedDeposit,
  seedFee,
  seedLot,
  seedPayment,
  seedPayout,
  seedPeople,
  type Ctx,
} from "./accounting.testHelpers";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";

const DECEMBER = { from: "2026-12-01", to: "2026-12-31" };
const SOLD_AT = sast("2026-12-01T12:00:00");

const check = (
  t: Ctx,
  range: { from: string; to: string } = DECEMBER,
  cursor: string | null = null,
  pageSize?: number
) =>
  as(t, ADMIN).query(api.admin.reconciliation.checkReconciliation, {
    ...range,
    cursor,
    ...(pageSize !== undefined && { pageSize }),
  });

/** Changes to the clean sold lot; `null` leaves that record out. */
interface Changes {
  lot?: Partial<Doc<"lots">>;
  buyerFee?: Partial<Doc<"lotFees">> | null;
  sellerFee?: Partial<Doc<"lotFees">> | null;
  payment?: Partial<Doc<"lotPayments">> | null;
  payout?: Partial<Doc<"sellerPayouts">> | null;
  /** A deposit credited to the lot; a clean sale has none. */
  deposit?: Partial<Doc<"registrationDeposits">>;
}

/**
 * Seeds a sold lot whose ledger, payment and payout agree, then applies the
 * changes.
 *
 * @param t - Test context
 * @param auctionId - The sale
 * @param changes - What differs
 * @returns The lot id
 */
async function seedSale(
  t: Ctx,
  auctionId: Id<"auctions">,
  changes: Changes = {}
): Promise<Id<"lots">> {
  const lotId = await seedLot(t, auctionId, {
    settledAt: SOLD_AT,
    ...changes.lot,
  });
  if (changes.buyerFee !== null) await seedFee(t, lotId, changes.buyerFee);
  if (changes.sellerFee !== null) {
    await seedFee(t, lotId, {
      appliedTo: "seller",
      feeName: "Auction Seller Commission",
      rate: 0.08,
      calculatedAmount: 8_000,
      ...changes.sellerFee,
    });
  }
  if (changes.deposit) await seedDeposit(t, lotId, changes.deposit);
  if (changes.payment === null) return lotId;
  const paymentId = await seedPayment(t, lotId, changes.payment);
  if (changes.payout !== null) {
    await seedPayout(t, lotId, paymentId, changes.payout);
  }
  return lotId;
}

/**
 * The issues reported for one changed sale.
 *
 * @param changes - What differs from a clean sale
 * @returns The issues without the lot's identity
 */
async function issuesFor(changes: Changes) {
  const t = makeContext();
  const auctionId = await seedPeople(t);
  await seedSale(t, auctionId, changes);
  const result = await check(t);
  return result.issues.map((issue) =>
    Object.fromEntries(
      Object.entries(issue).filter(
        ([key]) =>
          !["lotId", "lotTitle", "lotNumber", "paymentReference"].includes(key)
      )
    )
  );
}

describe("checkReconciliation", () => {
  it("is for admins only", async () => {
    const t = makeContext();
    await seedPeople(t);
    const args = { ...DECEMBER, cursor: null };
    await expect(
      t.query(api.admin.reconciliation.checkReconciliation, args)
    ).rejects.toThrow("Not authenticated");
    for (const user of [BUYER, SELLER]) {
      await expect(
        as(t, user).query(api.admin.reconciliation.checkReconciliation, args)
      ).rejects.toThrow("Not authorized");
    }
  });

  it("refuses a range that is not two South African days in order", async () => {
    const t = makeContext();
    await seedPeople(t);
    await expect(
      check(t, { from: "2026-12-02", to: "2026-12-01" })
    ).rejects.toThrow("before the first");
  });

  it("reports nothing for a sale whose records agree", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    await seedSale(t, auctionId);
    const result = await check(t);
    expect(result).toMatchObject({
      lotsChecked: 1,
      demoLotsWithoutPayment: 0,
      issues: [],
      isDone: true,
      undatedSoldLots: { count: 0, capped: false },
    });
  });

  it("names the lot and the payment reference", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedSale(t, auctionId, { payout: null });
    const { issues } = await check(t);
    expect(issues).toEqual([
      {
        type: "no_payout",
        lotId,
        lotTitle: "Kubota M110",
        lotNumber: 7,
        paymentReference: "AB-PAY01",
      },
    ]);
  });

  it("reports a legacy sale with no ledger rows and no payment", async () => {
    expect(
      await issuesFor({ buyerFee: null, sellerFee: null, payment: null })
    ).toEqual([{ type: "no_payment" }, { type: "no_ledger_rows" }]);
  });

  it("reports missing ledger rows once, without amount noise", async () => {
    expect(await issuesFor({ buyerFee: null, sellerFee: null })).toEqual([
      { type: "no_ledger_rows" },
    ]);
  });

  it("reports one missing side of the ledger", async () => {
    expect(await issuesFor({ buyerFee: null })).toEqual([
      { type: "premium_differs", ledger: 0, payment: 5_000 },
    ]);
    expect(await issuesFor({ sellerFee: null })).toEqual([
      { type: "commission_differs", ledger: 0, payout: 8_000 },
    ]);
  });

  it("compares the premium after its whole-rand rounding", async () => {
    // The ledger holds cents; the buyer is asked for whole rand (ADR 0017).
    expect(
      await issuesFor({ buyerFee: { calculatedAmount: 4_999.5 } })
    ).toEqual([]);
    expect(
      await issuesFor({ buyerFee: { calculatedAmount: 4_999.49 } })
    ).toEqual([{ type: "premium_differs", ledger: 4_999.49, payment: 5_000 }]);
  });

  it("compares the commission to the cent", async () => {
    expect(
      await issuesFor({ sellerFee: { calculatedAmount: 8_000.01 } })
    ).toEqual([
      { type: "commission_differs", ledger: 8_000.01, payout: 8_000 },
    ]);
  });

  it("reports a different sale price in the ledger or the payout", async () => {
    expect(await issuesFor({ buyerFee: { salePrice: 90_000 } })).toEqual([
      { type: "ledger_price_differs", ledger: 90_000, payment: 100_000 },
    ]);
    expect(
      await issuesFor({ payout: { salePrice: 99_000, payout: 89_800 } })
    ).toEqual([
      { type: "payout_price_differs", payout: 99_000, payment: 100_000 },
    ]);
  });

  it("compares with the lot's price when there is no payment", async () => {
    expect(
      await issuesFor({ lot: { currentPrice: 120_000 }, payment: null })
    ).toEqual([
      { type: "no_payment" },
      { type: "ledger_price_differs", ledger: 100_000, lot: 120_000 },
    ]);
  });

  it("reports stored payment and payout lines that do not add up", async () => {
    expect(await issuesFor({ payment: { total: 105_000 } })).toEqual([
      { type: "payment_total_differs", payment: 105_000, sum: 105_750 },
      { type: "payment_due_differs", payment: 105_750, sum: 105_000 },
    ]);
    expect(
      await issuesFor({ payment: { depositCredit: 5_000 }, deposit: {} })
    ).toEqual([
      { type: "payment_due_differs", payment: 105_750, sum: 100_750 },
    ]);
    expect(await issuesFor({ payout: { payout: 90_800.01 } })).toEqual([
      { type: "payout_total_differs", payout: 90_800.01, sum: 90_800 },
    ]);
  });

  it("reports a payout whose payment is missing or unconfirmed", async () => {
    expect(
      await issuesFor({
        payment: { status: "paid_claimed", confirmedAt: undefined },
      })
    ).toEqual([{ type: "payout_without_confirmed_payment", payout: 90_800 }]);

    const t = makeContext();
    const auctionId = await seedPeople(t);
    await seedSale(t, auctionId);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("lotPayments").collect()) {
        await ctx.db.delete("lotPayments", row._id);
      }
    });
    const { issues } = await check(t);
    expect(issues.map((issue) => issue.type)).toEqual([
      "no_payment",
      "payout_without_confirmed_payment",
    ]);
  });

  it("reports a seller or buyer that is not the lot's", async () => {
    expect(await issuesFor({ payment: { sellerId: "user_other" } })).toEqual([
      { type: "payment_seller_differs" },
    ]);
    expect(await issuesFor({ payment: { buyerId: "user_other" } })).toEqual([
      { type: "payment_buyer_differs" },
    ]);
    expect(await issuesFor({ payout: { sellerId: "user_other" } })).toEqual([
      { type: "payout_seller_differs" },
    ]);
  });

  it("reports a payout that names another payment", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const other = await seedSale(t, auctionId, {
      lot: { status: "unsold" },
      payout: null,
    });
    const otherPayment = await t.run(async (ctx) => {
      const row = await ctx.db
        .query("lotPayments")
        .withIndex("by_lotId", (q) => q.eq("lotId", other))
        .first();
      return row?._id;
    });
    await seedSale(t, auctionId, { payout: { paymentId: otherPayment } });
    const { issues } = await check(t);
    expect(issues.map((issue) => issue.type)).toEqual(["payout_link_differs"]);
  });

  it("checks the payout's VAT against its own stored rate", async () => {
    expect(
      await issuesFor({ payout: { vat: 1_200.01, payout: 90_799.99 } })
    ).toEqual([{ type: "payout_vat_differs", payout: 1_200.01, sum: 1_200 }]);
    // An older sale at another rate agrees with itself.
    expect(
      await issuesFor({
        payout: { vatRatePct: 14, vat: 1_120, payout: 90_880 },
      })
    ).toEqual([]);
  });

  it("reports a deposit credit the buyer's deposit does not show", async () => {
    const credited = { depositCredit: 5_000, amountDue: 100_750 };
    expect(await issuesFor({ payment: credited, deposit: {} })).toEqual([]);
    expect(await issuesFor({ payment: credited })).toEqual([
      { type: "deposit_credit_differs", payment: 5_000, deposit: 0 },
    ]);
    expect(await issuesFor({ deposit: {} })).toEqual([
      { type: "deposit_credit_differs", payment: 0, deposit: 5_000 },
    ]);
    // Someone else's deposit on this lot is not this buyer's credit.
    expect(
      await issuesFor({ payment: credited, deposit: { userId: "user_other" } })
    ).toEqual([{ type: "deposit_credit_differs", payment: 5_000, deposit: 0 }]);
  });

  it("reads an older credit with no amount as the whole deposit", async () => {
    expect(
      await issuesFor({
        payment: { depositCredit: 5_000, amountDue: 100_750 },
        deposit: { creditedAmount: undefined },
      })
    ).toEqual([]);
  });

  it("counts an imported demo sale with no records at all", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    await seedSale(t, auctionId, {
      lot: { winnerId: "mock-bidder-1" },
      buyerFee: null,
      sellerFee: null,
      payment: null,
    });
    const result = await check(t);
    expect(result.issues).toEqual([]);
    expect(result.demoLotsWithoutPayment).toBe(1);
  });

  it("still checks the ledger of a demo sale that has one", async () => {
    expect(
      await issuesFor({
        lot: { winnerId: "mock-bidder-1", currentPrice: 120_000 },
        payment: null,
      })
    ).toEqual([
      { type: "ledger_price_differs", ledger: 100_000, lot: 120_000 },
    ]);
  });

  it("counts demo sales without a payment instead of reporting them", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    await seedSale(t, auctionId, {
      lot: { winnerId: "mock-bidder-1" },
      payment: null,
    });
    const result = await check(t);
    expect(result.issues).toEqual([]);
    expect(result).toMatchObject({
      lotsChecked: 1,
      demoLotsWithoutPayment: 1,
    });
  });

  it("does not check part of an oversized ledger", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedSale(t, auctionId);
    for (let i = 0; i < 49; i++) {
      await seedFee(t, lotId, { calculatedAmount: 0 });
    }
    const { issues } = await check(t);
    expect(issues.map((issue) => issue.type)).toEqual(["ledger_too_large"]);
  });

  it("checks lots sold on whole South African days only", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    for (const at of [
      "2026-11-30T23:59:59.999",
      "2026-12-01T00:00:00.000",
      "2026-12-31T23:59:59.999",
      "2027-01-01T00:00:00.000",
    ]) {
      await seedSale(t, auctionId, {
        lot: { settledAt: sast(at) },
        payment: null,
      });
    }
    await seedSale(t, auctionId, { lot: { status: "unsold" } });
    const result = await check(t);
    expect(result.lotsChecked).toBe(2);
    expect(result.issues).toHaveLength(2);
  });

  it("checks every lot across pages", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const seeded: Id<"lots">[] = [];
    for (let i = 0; i < 5; i++) {
      seeded.push(await seedSale(t, auctionId, { payment: null }));
    }
    const found: Id<"lots">[] = [];
    let cursor: string | null = null;
    let checked = 0;
    let pages = 0;
    for (;;) {
      const page: Awaited<ReturnType<typeof check>> = await check(
        t,
        DECEMBER,
        cursor,
        2
      );
      found.push(...page.issues.map((issue) => issue.lotId));
      checked += page.lotsChecked;
      pages++;
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(checked).toBe(5);
    expect(found.sort()).toEqual(seeded.sort());
  });

  it("says how many sold lots have no sale date to filter on", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    await seedSale(t, auctionId, { lot: { settledAt: undefined } });
    const result = await check(t);
    expect(result).toMatchObject({
      lotsChecked: 0,
      undatedSoldLots: { count: 1, capped: false },
    });
  });

  it("changes nothing", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    await seedSale(t, auctionId, {
      payment: { total: 1 },
      payout: { commission: 1 },
    });
    const snapshot = () =>
      t.run(async (ctx) => ({
        lots: await ctx.db.query("lots").collect(),
        fees: await ctx.db.query("lotFees").collect(),
        payments: await ctx.db.query("lotPayments").collect(),
        payouts: await ctx.db.query("sellerPayouts").collect(),
        audit: await ctx.db.query("auditLogs").collect(),
        deposits: await ctx.db.query("registrationDeposits").collect(),
      }));
    const before = await snapshot();
    const { issues } = await check(t);
    expect(issues.length).toBeGreaterThan(0);
    expect(await snapshot()).toEqual(before);
  });
});
