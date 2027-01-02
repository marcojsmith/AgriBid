/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

import {
  ADMIN,
  BUYER,
  SELLER,
  as,
  makeContext,
  sast,
  seedFee,
  seedLot,
  seedPayment,
  seedPayout,
  seedPeople,
  type Ctx,
} from "./accounting.testHelpers";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { toCents } from "./lib/money";
import { encryptPII } from "./lib/encryption";
import { createSellerPayout } from "./lib/sellerPayouts";

/**
 * A sold, paid-for lot with a payout owed (R 8 000 commission by default).
 *
 * @param t - Test context
 * @param payout - Payout fields to change
 * @param lot - Lot fields to change
 * @param rows - Seller fee rows in the ledger before the payout is written
 * @returns The sale, lot and payment ids
 */
async function seedSale(
  t: Ctx,
  payout: Partial<Doc<"sellerPayouts">> = {},
  lot: Partial<Doc<"lots">> = {},
  rows: Partial<Doc<"lotFees">>[] = [{}]
) {
  const auctionId = await seedPeople(t);
  const lotId = await seedLot(t, auctionId, lot);
  const paymentId = await seedPayment(t, lotId);
  for (const row of rows) await sellerRow(t, lotId, row);
  await seedPayout(t, lotId, paymentId, payout);
  return { auctionId, lotId, paymentId };
}

/**
 * A seller-side fee ledger row.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @param overrides - Fields to change
 * @returns The row id
 */
const sellerRow = (
  t: Ctx,
  lotId: Id<"lots">,
  overrides: Partial<Doc<"lotFees">> = {}
) =>
  seedFee(t, lotId, {
    appliedTo: "seller",
    feeName: "Auction Seller Commission",
    rate: 0.08,
    calculatedAmount: 8_000,
    ...overrides,
  });

/**
 * A fixed seller fee's ledger fields.
 *
 * @param amount - Rand
 * @returns The fields
 */
const fixedFee = (amount: number): Partial<Doc<"lotFees">> => ({
  source: "fee_row",
  feeName: "Admin fee",
  feeType: "fixed",
  rate: amount,
  calculatedAmount: amount,
});

const statement = (t: Ctx, lotId: Id<"lots">, user = SELLER) =>
  as(t, user).query(api.sellerStatements.getMyPayoutStatement, { lotId });

/**
 * The lines' sum, in cents.
 *
 * @param lines - Statement lines
 * @returns Cents
 */
const lineCents = (lines: { amount: number }[]) =>
  lines.reduce((sum, line) => sum + toCents(line.amount), 0);

describe("getMyPayoutStatement", () => {
  it("returns a pending statement from the stored payout row", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t, { commissionRate: 0.08 });
    // Buyer rows never appear.
    await seedFee(t, lotId);

    expect(await statement(t, lotId)).toEqual({
      lotId,
      title: "Kubota M110",
      lotNumber: 7,
      saleTitle: "Spring Clearance",
      sellerName: "Highveld Implements",
      paymentReference: "AB-PAY01",
      buyerPaymentConfirmedAt: sast("2026-12-02T12:00:00"),
      dueAt: sast("2026-12-09T12:00:00"),
      status: "pending",
      salePrice: 100_000,
      commission: 8_000,
      commissionRate: 0.08,
      vatRatePct: 15,
      vat: 1_200,
      payout: 90_800,
      lines: [{ name: "Auction Seller Commission", rate: 0.08, amount: 8_000 }],
    });
  });

  it("adds the transfer date and reference once paid", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t, {
      status: "paid",
      paidAt: sast("2026-12-04T12:00:00"),
      paidReference: "EFT-778",
      paidBy: ADMIN,
    });

    const result = await statement(t, lotId);

    expect(result).toMatchObject({
      status: "paid",
      paidAt: sast("2026-12-04T12:00:00"),
      transferReference: "EFT-778",
    });
    expect(JSON.stringify(result)).not.toContain(ADMIN);
  });

  it("lists every ledger row, with a rate only for percentages", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(
      t,
      { commission: 8_250.55, vat: 1_237.58, payout: 90_511.87 },
      {},
      [{}, fixedFee(250.55)]
    );

    const result = await statement(t, lotId);

    expect(result?.lines).toEqual([
      { name: "Auction Seller Commission", rate: 0.08, amount: 8_000 },
      { name: "Admin fee", amount: 250.55 },
    ]);
    expect(lineCents(result?.lines ?? [])).toBe(toCents(8_250.55));
    expect(result).not.toHaveProperty("commissionRate");
  });

  it("derives the commission line the ledger does not hold (lot snapshot)", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(
      t,
      { commissionRate: 0.08 },
      { resolvedSellerCommissionPct: 0.08 },
      []
    );

    expect((await statement(t, lotId))?.lines).toEqual([
      { name: "Auction Seller Commission", rate: 0.08, amount: 8_000 },
    ]);
  });

  it.each([
    ["with the snapshot's rate when it gives the amount", 0.08, 0.08],
    ["without a rate when the snapshot's does not", 0.07, undefined],
    ["without a rate when the lot has no snapshot", undefined, undefined],
  ])("derives it beside fixed rows, %s", async (_case, snapshot, rate) => {
    const t = makeContext();
    const { lotId } = await seedSale(
      t,
      { commission: 8_100.1, vat: 1_215.02, payout: 90_684.88 },
      { resolvedSellerCommissionPct: snapshot },
      [fixedFee(100.1)]
    );

    const result = await statement(t, lotId);

    expect(result?.lines).toStrictEqual([
      { name: "Admin fee", amount: 100.1 },
      {
        name:
          snapshot === undefined
            ? "Seller Commission"
            : "Auction Seller Commission",
        ...(rate !== undefined && { rate }),
        amount: 8_000,
      },
    ]);
    expect(lineCents(result?.lines ?? [])).toBe(toCents(8_100.1));
  });

  it("leaves out a fee row written after the payout", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t);
    await sellerRow(t, lotId, fixedFee(500));

    expect((await statement(t, lotId))?.lines).toEqual([
      { name: "Auction Seller Commission", rate: 0.08, amount: 8_000 },
    ]);
  });

  it.each([
    ["rows add up to more than was charged", { calculatedAmount: 9_000 }],
    ["a percentage row adds up to less", { calculatedAmount: 7_000 }],
    ["fixed rows alone exceed it", fixedFee(8_500)],
  ])("shows the stored commission alone when %s", async (_case, row) => {
    const t = makeContext();
    const { lotId } = await seedSale(t, { commissionRate: 0.08 }, {}, [row]);

    expect((await statement(t, lotId))?.lines).toEqual([
      { name: "Seller Commission", rate: 0.08, amount: 8_000 },
    ]);
  });

  it("has no lines when nothing was charged", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(
      t,
      {
        commission: 0,
        vat: 0,
        payout: 100_000,
      },
      {},
      []
    );

    expect((await statement(t, lotId))?.lines).toEqual([]);
  });

  it("matches a setting commission, and ignores later rate changes", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedLot(t, auctionId, { currentPrice: 3_123 });
    const paymentId = await seedPayment(t, lotId, { bid: 3_123 });
    const setSetting = (key: string, value: number) =>
      t.run(async (ctx) => {
        const row = await ctx.db
          .query("settings")
          .withIndex("by_key", (q) => q.eq("key", key))
          .unique();
        if (row) await ctx.db.patch("settings", row._id, { value });
        else await ctx.db.insert("settings", { key, value, updatedAt: 1 });
      });
    await setSetting("seller_commission_pct", 8);
    await setSetting("vat_rate_pct", 15);
    await t.run(async (ctx) => {
      await createSellerPayout(
        ctx,
        { _id: paymentId, lotId, sellerId: SELLER, bid: 3_123 },
        sast("2026-12-02T12:00:00")
      );
    });
    // Marks the row the setting wrote, to tell it from a derived line.
    await t.run(async (ctx) => {
      const row = await ctx.db.query("lotFees").unique();
      if (row) {
        await ctx.db.patch("lotFees", row._id, { feeName: "Ledger row" });
      }
    });
    const before = await statement(t, lotId);

    await setSetting("seller_commission_pct", 12);
    await setSetting("vat_rate_pct", 20);

    expect(before).toMatchObject({
      commission: 249.84,
      vatRatePct: 15,
      vat: 37.48,
      payout: 2_835.68,
      lines: [{ name: "Ledger row", rate: 0.08, amount: 249.84 }],
    });
    expect(await statement(t, lotId)).toEqual(before);
  });

  it("names nothing about the buyer and no ID, contact or address", async () => {
    const t = makeContext();
    const { lotId } = await seedSale(t);

    const text = JSON.stringify(await statement(t, lotId));

    // What `seedPeople` puts on every profile. Profiles hold no bank details.
    for (const secret of [
      BUYER,
      "Thandi",
      "secret-id-number",
      "secret-phone",
      "secret-email@example.com",
      "secret-collection-address",
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  describe("seller name", () => {
    const setProfile = (t: Ctx, patch: Partial<Doc<"profiles">>) =>
      t.run(async (ctx) => {
        const row = await ctx.db
          .query("profiles")
          .withIndex("by_userId", (q) => q.eq("userId", SELLER))
          .unique();
        if (row) await ctx.db.patch("profiles", row._id, patch);
      });

    it.each([
      [
        "the company name first",
        { companyName: "  Karoo Boerdery  ", fullName: "Sipho Dlamini" },
        "Karoo Boerdery",
      ],
      [
        "else the registration full name",
        { fullName: "Sipho Dlamini", firstName: "S", lastName: "D" },
        "Sipho Dlamini",
      ],
      [
        "else the first and last names",
        { firstName: "Sipho", lastName: "Dlamini" },
        "Sipho Dlamini",
      ],
      ["else the account name", { companyName: " " }, "Highveld Implements"],
    ])("is %s", async (_case, patch, expected) => {
      const t = makeContext();
      const { lotId } = await seedSale(t);
      await setProfile(t, patch);

      expect((await statement(t, lotId))?.sellerName).toBe(expected);
    });

    it("decrypts a stored name, and skips one that cannot be read", async () => {
      const t = makeContext();
      const { lotId } = await seedSale(t);
      const stored = await encryptPII("Sipho Dlamini");
      await setProfile(t, { fullName: stored });
      expect((await statement(t, lotId))?.sellerName).toBe("Sipho Dlamini");

      await setProfile(t, {
        fullName: `${"A".repeat(16)}.${"B".repeat(32)}`,
      });
      expect((await statement(t, lotId))?.sellerName).toBe(
        "Highveld Implements"
      );
    });

    it("is left out when the profile has no name", async () => {
      const t = makeContext();
      const { lotId } = await seedSale(t);
      await setProfile(t, { name: undefined });

      expect(await statement(t, lotId)).not.toHaveProperty("sellerName");
    });
  });

  describe("returns null", () => {
    it("signed out", async () => {
      const t = makeContext();
      const { lotId } = await seedSale(t);

      expect(
        await t.query(api.sellerStatements.getMyPayoutStatement, { lotId })
      ).toBeNull();
    });

    it.each([
      ["another seller", "user_other"],
      ["the buyer", BUYER],
      ["an admin who is not the seller", ADMIN],
    ])("for %s", async (_who, user) => {
      const t = makeContext();
      const { lotId } = await seedSale(t);

      expect(await statement(t, lotId, user)).toBeNull();
    });

    it("for an unknown lot", async () => {
      const t = makeContext();
      const { lotId } = await seedSale(t);
      await t.run(async (ctx) => ctx.db.delete("lots", lotId));

      expect(await statement(t, lotId)).toBeNull();
    });

    it("for an unsold lot", async () => {
      const t = makeContext();
      const { lotId } = await seedSale(t, {}, { status: "unsold" });

      expect(await statement(t, lotId)).toBeNull();
    });

    it("for a sold lot with no payout row", async () => {
      const t = makeContext();
      const lotId = await seedLot(t, await seedPeople(t));
      await seedPayment(t, lotId);

      expect(await statement(t, lotId)).toBeNull();
    });

    it("when the payout is owed to someone else", async () => {
      const t = makeContext();
      const { lotId } = await seedSale(t, { sellerId: "user_previous" });

      expect(await statement(t, lotId)).toBeNull();
    });
  });
});
