/// <reference types="vite/client" />

/**
 * New rates carry at most four decimal places of a percentage (ADR 0023), so
 * the payout's rate units never round a rate an admin entered. Each admin
 * input that sets a seller (or sale) rate refuses anything finer; rows stored
 * before the limit are left as they are.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const TOO_FINE = /at most 4 decimal places/;

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

/**
 * A test context with an admin profile.
 *
 * @returns The context and the admin's client
 */
async function setup() {
  const t = makeContext();
  const now = Date.now();
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: ADMIN,
      role: "admin",
      isVerified: true,
      createdAt: now,
      updatedAt: now,
    });
  });
  return { t, admin: t.withIdentity({ subject: ADMIN }), now };
}

/**
 * Seeds an approved lot that is ready for a sale.
 *
 * @param t - Test context
 * @returns The lot id
 */
async function seedApprovedLot(t: Ctx): Promise<Id<"lots">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const images = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        ctx.storage.store(new Blob([String(index)], { type: "image/jpeg" }))
      )
    );
    return await ctx.db.insert("lots", {
      title: "Tractor",
      make: "John Deere",
      model: "1140",
      year: 1986,
      operatingHours: 5100,
      location: "Pretoria",
      province: "gauteng",
      collectionAddress: "encrypted",
      images,
      reservePrice: 0,
      startingPrice: 1000,
      currentPrice: 1000,
      minIncrement: 100,
      sellerId: "seller",
      status: "approved",
      createdAt: now,
      updatedAt: now,
    });
  });
}

describe("rates carry at most four decimal places of a percentage", () => {
  it("refuses a finer seller commission setting and keeps four places", async () => {
    const { admin } = await setup();
    await expect(
      admin.mutation(api.admin.platformSettings.updateSellerCosts, {
        commissionPct: 8.000049,
        listingFee: 0,
        payoutDays: 7,
      })
    ).rejects.toThrow(TOO_FINE);
    await admin.mutation(api.admin.platformSettings.updateSellerCosts, {
      commissionPct: 8.0049,
      listingFee: 0,
      payoutDays: 7,
    });
  });

  it("refuses finer sale fee defaults on create and update", async () => {
    const { admin, now } = await setup();
    const sale = {
      title: "Equipment sale",
      location: "Online",
      startTime: now + 60_000,
      endTime: now + 3_600_000,
    };
    await expect(
      admin.mutation(api.auctions.mutations.adminCrud.createAuction, {
        ...sale,
        defaultSellerCommissionPct: 0.08000049,
      })
    ).rejects.toThrow(TOO_FINE);
    await expect(
      admin.mutation(api.auctions.mutations.adminCrud.createAuction, {
        ...sale,
        defaultBuyerPremiumPct: 0.12000001,
      })
    ).rejects.toThrow(TOO_FINE);
    const auctionId = await admin.mutation(
      api.auctions.mutations.adminCrud.createAuction,
      { ...sale, defaultSellerCommissionPct: 0.080049 }
    );
    await expect(
      admin.mutation(api.auctions.mutations.adminCrud.updateAuction, {
        auctionId,
        defaultSellerCommissionPct: 0.08000049,
      })
    ).rejects.toThrow(TOO_FINE);
    // A percentage divided by 100 in the browser carries float noise.
    await admin.mutation(api.auctions.mutations.adminCrud.updateAuction, {
      auctionId,
      defaultSellerCommissionPct: 1.1 / 100,
    });
  });

  it("refuses a finer percentage fee row", async () => {
    const { admin } = await setup();
    const fee = {
      name: "Seller Commission",
      feeType: "percentage" as const,
      appliesTo: "seller" as const,
      isActive: true,
      visibleToBuyer: false,
      visibleToSeller: true,
    };
    await expect(
      admin.mutation(api.admin.createPlatformFee, {
        ...fee,
        value: 0.08000049,
      })
    ).rejects.toThrow(TOO_FINE);
    const { feeId } = await admin.mutation(api.admin.createPlatformFee, {
      ...fee,
      value: 0.080049,
    });
    await expect(
      admin.mutation(api.admin.updatePlatformFee, {
        feeId,
        value: 0.08000049,
      })
    ).rejects.toThrow(TOO_FINE);
  });

  it("will not snapshot a finer commission stored on an older sale", async () => {
    const { t, admin, now } = await setup();
    const auctionId = await admin.mutation(
      api.auctions.mutations.adminCrud.createAuction,
      {
        title: "Older sale",
        location: "Online",
        startTime: now + 60_000,
        endTime: now + 3_600_000,
      }
    );
    // Stored before the limit: left as it is, but not copied to a lot.
    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", auctionId, {
        defaultSellerCommissionPct: 0.08000049,
      });
    });
    const lotId = await seedApprovedLot(t);
    await expect(
      admin.mutation(api.auctions.mutations.assignment.assignLotToAuction, {
        auctionId,
        lotId,
      })
    ).rejects.toThrow(TOO_FINE);

    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", auctionId, {
        defaultSellerCommissionPct: 0.080049,
      });
    });
    await admin.mutation(api.auctions.mutations.assignment.assignLotToAuction, {
      auctionId,
      lotId,
    });
    const lot = await t.run(async (ctx) => await ctx.db.get("lots", lotId));
    expect(lot?.resolvedSellerCommissionPct).toBe(0.080049);
  });
});
