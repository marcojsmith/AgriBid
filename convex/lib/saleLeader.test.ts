import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import schema from "../schema";
import { currentSaleLeadingBid } from "./saleLeader";
import type { Id } from "../_generated/dataModel";

const modules = import.meta.glob("../**/*.*s");
const OLD_SALE = 1_000;
const NEW_SALE = 2_000;

/**
 * Inserts a relisted lot (stamped with the new sale) and its bids.
 *
 * @param t - Test context
 * @param stamp - The lot's sale stamp, or undefined for a lot from before tagging
 * @param bids - Bids to insert, oldest first
 * @returns The lot id
 */
async function setup(
  t: ReturnType<typeof convexTest>,
  stamp: number | undefined,
  bids: {
    bidderId: string;
    amount: number;
    saleAssignedAt?: number;
    status?: "valid" | "voided";
    winsTie?: boolean;
  }[]
): Promise<Id<"lots">> {
  return await t.run(async (ctx) => {
    const lotId = await ctx.db.insert("lots", {
      title: "Lot",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 100,
      location: "Malmesbury",
      reservePrice: 300,
      startingPrice: 100,
      currentPrice: 200,
      minIncrement: 10,
      sellerId: "seller-1",
      status: "assigned",
      saleAssignedAt: stamp,
      images: [],
    });
    let timestamp = 10_000;
    for (const bid of bids) {
      await ctx.db.insert("bids", {
        lotId,
        timestamp: (timestamp += 1000),
        status: "valid",
        ...bid,
      });
    }
    return lotId;
  });
}

describe("currentSaleLeadingBid", () => {
  it("ignores a higher bid from an earlier sale of the lot", async () => {
    const t = convexTest(schema, modules);
    const lotId = await setup(t, NEW_SALE, [
      { bidderId: "old", amount: 900, saleAssignedAt: OLD_SALE },
      { bidderId: "new", amount: 150, saleAssignedAt: NEW_SALE },
    ]);
    const leader = await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", lotId);
      return lot ? await currentSaleLeadingBid(ctx, lot) : undefined;
    });
    expect(leader?.bidderId).toBe("new");
  });

  it("is undefined when the current sale has no bid yet", async () => {
    const t = convexTest(schema, modules);
    const lotId = await setup(t, NEW_SALE, [
      { bidderId: "old", amount: 900, saleAssignedAt: OLD_SALE },
    ]);
    const leader = await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", lotId);
      return lot ? await currentSaleLeadingBid(ctx, lot) : undefined;
    });
    expect(leader ?? undefined).toBeUndefined();
  });

  it("skips voided bids and gives a tie to the earlier bid", async () => {
    const t = convexTest(schema, modules);
    const lotId = await setup(t, NEW_SALE, [
      { bidderId: "first", amount: 200, saleAssignedAt: NEW_SALE },
      { bidderId: "second", amount: 200, saleAssignedAt: NEW_SALE },
      {
        bidderId: "voided",
        amount: 999,
        saleAssignedAt: NEW_SALE,
        status: "voided",
      },
    ]);
    const leader = await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", lotId);
      return lot ? await currentSaleLeadingBid(ctx, lot) : undefined;
    });
    expect(leader?.bidderId).toBe("first");
  });

  it("reads all bids for a lot with no sale stamp, skipping voided ones", async () => {
    const t = convexTest(schema, modules);
    const lotId = await setup(t, undefined, [
      { bidderId: "a", amount: 120 },
      { bidderId: "b", amount: 500, status: "voided" },
      { bidderId: "c", amount: 130 },
    ]);
    const leader = await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", lotId);
      return lot ? await currentSaleLeadingBid(ctx, lot) : undefined;
    });
    expect(leader?.bidderId).toBe("c");
  });

  it("is undefined for an unstamped lot with no valid bid", async () => {
    const t = convexTest(schema, modules);
    const lotId = await setup(t, undefined, [
      { bidderId: "a", amount: 120, status: "voided" },
    ]);
    const leader = await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", lotId);
      return lot ? await currentSaleLeadingBid(ctx, lot) : undefined;
    });
    expect(leader ?? undefined).toBeUndefined();
  });
});
