/// <reference types="vite/client" />

/**
 * One cents rule for the seller payout on every surface (ADR 0023). The cases
 * come from the table the Sell estimate and fee breakdown tests use; this file
 * runs the real server paths: settlement's ledger row (what the fee breakdown
 * shows), the payout snapshot at confirmation (the admin list and Sale
 * details), and the live breakdowns for lots with no ledger row.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { SELLER_PAYOUT_CASES } from "../src/test/sellerPayoutCases";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { calculateAndRecordFees } from "./auctions/internal";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const SELLER = "user_seller";
const BUYER = "user_buyer";
const ADMIN = "user_admin";
const DAY = 24 * 60 * 60 * 1000;

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;
const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

/** Where the seller commission rate comes from. */
type Source = "auction snapshot" | "fee row";

/**
 * Seeds the people and a sold lot at `salePrice`, with the commission rate on
 * the lot's snapshot or as an active seller fee row.
 *
 * @param t - Test context
 * @param salePrice - Hammer price
 * @param commissionPct - The commission percentage
 * @param source - Where the rate lives
 * @returns The lot id
 */
async function seedSoldLot(
  t: Ctx,
  salePrice: number,
  commissionPct: number,
  source: Source
): Promise<Id<"lots">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    for (const [userId, role] of [
      [SELLER, "seller"],
      [BUYER, "buyer"],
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
      title: "Clearance",
      status: "closed",
      startTime: now - 3 * DAY,
      endTime: now - DAY,
      createdBy: ADMIN,
      createdAt: now,
      updatedAt: now,
    });
    if (source === "fee row") {
      await ctx.db.insert("platformFees", {
        name: "Seller Commission",
        feeType: "percentage",
        value: commissionPct / 100,
        appliesTo: "seller",
        isActive: true,
        visibleToBuyer: false,
        visibleToSeller: true,
        sortOrder: 1,
        createdAt: now,
        updatedAt: now,
      });
    }
    return await ctx.db.insert("lots", {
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
      ...(source === "auction snapshot" && {
        resolvedSellerCommissionPct: commissionPct / 100,
      }),
      createdAt: now,
    });
  });
}

/**
 * Creates the buyer's awaiting payment and confirms it as an admin, which
 * writes the payout snapshot.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @param salePrice - Hammer price
 */
async function confirmPayment(
  t: Ctx,
  lotId: Id<"lots">,
  salePrice: number
): Promise<void> {
  const paymentId = await t.run(async (ctx) => {
    const now = Date.now();
    return await ctx.db.insert("lotPayments", {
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
  });
  await as(t, ADMIN).mutation(api.admin.lotPayments.confirmLotPayment, {
    paymentId,
  });
}

/**
 * The seller's fee lines as the fee breakdown reads them, summed.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @returns The seller fees in rand
 */
async function feeBreakdownCommission(
  t: Ctx,
  lotId: Id<"lots">
): Promise<number> {
  const fees = await as(t, SELLER).query(api.admin.getLotFeesForUser, {
    lotId,
  });
  return fees.sellerFees.reduce((sum, fee) => sum + fee.calculatedAmount, 0);
}

describe("seller payout cents agree on every surface", () => {
  const SOURCES: Source[] = ["auction snapshot", "fee row"];
  const rows = SELLER_PAYOUT_CASES.flatMap((c) =>
    SOURCES.map((source) => ({ ...c, source }))
  );

  it.each(rows)("settled from the $source: $label", async (c) => {
    const t = makeContext();
    const lotId = await seedSoldLot(t, c.salePrice, c.commissionPct, c.source);
    await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", lotId);
      if (!lot) throw new Error("no lot");
      await calculateAndRecordFees(ctx, lot, c.salePrice);
    });

    // The ledger row, which the fee breakdown shows.
    expect(await feeBreakdownCommission(t, lotId)).toBe(c.commission);

    await confirmPayment(t, lotId, c.salePrice);
    const expected = {
      salePrice: c.salePrice,
      commission: c.commission,
      vat: c.vat,
      payout: c.payout,
    };

    const list = await as(t, ADMIN).query(api.admin.sellerPayouts.listPayouts, {
      status: "pending",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(list.page).toHaveLength(1);
    expect(list.page[0]).toMatchObject(expected);

    const sale = await as(t, SELLER).query(api.sellerSales.getMySaleDetails, {
      lotId,
    });
    expect(sale?.payout).toMatchObject(expected);
  });

  it.each(SELLER_PAYOUT_CASES)(
    "with no ledger row, from the lot's snapshot: $label",
    async (c) => {
      const t = makeContext();
      const lotId = await seedSoldLot(
        t,
        c.salePrice,
        c.commissionPct,
        "auction snapshot"
      );
      // The fee breakdown's line for a lot settled before snapshot rows.
      expect(await feeBreakdownCommission(t, lotId)).toBe(c.commission);
      // Sale details' live breakdown before the buyer pays.
      const sale = await as(t, SELLER).query(api.sellerSales.getMySaleDetails, {
        lotId,
      });
      expect(sale?.payout).toMatchObject({
        commission: c.commission,
        vat: c.vat,
        payout: c.payout,
      });
    }
  );

  it.each(SELLER_PAYOUT_CASES)(
    "with no ledger row or snapshot, from the commission setting: $label",
    async (c) => {
      const t = makeContext();
      const lotId = await seedSoldLot(
        t,
        c.salePrice,
        c.commissionPct,
        "fee row"
      );
      await t.run(async (ctx) => {
        // Drop the fee row: only the setting is left.
        for (const fee of await ctx.db.query("platformFees").collect()) {
          await ctx.db.delete("platformFees", fee._id);
        }
        await ctx.db.insert("settings", {
          key: "seller_commission_pct",
          value: c.commissionPct,
          updatedAt: 1,
        });
      });
      const sale = await as(t, SELLER).query(api.sellerSales.getMySaleDetails, {
        lotId,
      });
      expect(sale?.payout).toMatchObject({
        commission: c.commission,
        vat: c.vat,
        payout: c.payout,
      });
    }
  );
});
