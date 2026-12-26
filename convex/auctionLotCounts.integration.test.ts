/// <reference types="vite/client" />

/**
 * Integration coverage (real in-memory Convex backend) for the per-sale
 * buyer-visible lot counter (`lots:<auctionId>`): every path that changes it,
 * the backfill, and the public reads that now show the exact count instead of
 * the capped "20+".
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import { resolveConsideration, settleLot } from "./auctions/internal";
import { AUCTION_SUMMARY_LOT_CAP } from "./constants";
import {
  auctionLotCounterName,
  getAuctionLotCount,
  recountAuctionLots,
  syncAuctionLotCount,
} from "./lib/lotCounters";
import { backfillAuctionLotCountsHandler } from "./migrations";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const SELLER = "user_seller";

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

type LotStatus =
  "approved" | "pending_review" | "assigned" | "sold" | "unsold" | "rejected";

interface World {
  categoryId: Id<"equipmentCategories">;
  auctionA: Id<"auctions">;
  auctionB: Id<"auctions">;
}

/**
 * Seeds an admin, a seller, a category and two published sales.
 *
 * @param t - The convex-test context.
 * @returns The created category and sales.
 */
async function seedWorld(t: TestContext): Promise<World> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    for (const [userId, role] of [
      [ADMIN, "admin"],
      [SELLER, "seller"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        name: userId,
        role,
        isVerified: true,
        kycStatus: "verified",
        createdAt: now,
        updatedAt: now,
      });
    }
    const categoryId = await ctx.db.insert("equipmentCategories", {
      name: "Tractors",
      isActive: true,
    });
    const auction = (title: string) =>
      ctx.db.insert("auctions", {
        title,
        status: "published",
        startTime: now - 60_000,
        endTime: now + 600_000,
        createdBy: ADMIN,
        createdAt: now,
        updatedAt: now,
      });
    return {
      categoryId,
      auctionA: await auction("Sale A"),
      auctionB: await auction("Sale B"),
    };
  });
}

/**
 * Inserts a lot straight into the table (no counter is touched).
 *
 * @param t - The convex-test context.
 * @param world - Seeded fixtures.
 * @param overrides - Per-lot fields.
 * @param overrides.status - Lot status.
 * @param overrides.auctionId - Parent sale.
 * @param overrides.hidden - Whether flags hide the lot.
 * @returns The new lot id.
 */
async function insertLot(
  t: TestContext,
  world: World,
  overrides: {
    status?: LotStatus;
    auctionId?: Id<"auctions">;
    hidden?: boolean;
  } = {}
): Promise<Id<"lots">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("lots", {
      title: "Tractor",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 10,
      location: "Pretoria",
      categoryId: world.categoryId,
      reservePrice: 100,
      startingPrice: 100,
      currentPrice: 100,
      minIncrement: 10,
      sellerId: SELLER,
      status: overrides.status ?? "approved",
      auctionId: overrides.auctionId,
      hiddenByFlags: overrides.hidden,
      images: { additional: [] },
      createdAt: Date.now(),
    })
  );
}

/**
 * Reads a sale's counter row straight from the database.
 *
 * @param t - The convex-test context.
 * @param auctionId - The sale.
 * @returns The stored count, or null when there is no counter row.
 */
const counterOf = (t: TestContext, auctionId: Id<"auctions">) =>
  t.run(async (ctx) => getAuctionLotCount(ctx, auctionId));

const asAdmin = (t: TestContext) => t.withIdentity({ subject: ADMIN });

/** Result of one backfill batch. */
interface BatchOutcome {
  processed: number;
  updated: number;
  isDone: boolean;
  continueCursor: string | null;
}

/**
 * Runs the backfill to completion, one sale per batch.
 *
 * @param t - The convex-test context.
 * @returns Total sales processed and counters changed.
 */
async function runBackfill(t: TestContext) {
  let cursor: string | null = null;
  let processed = 0;
  let updated = 0;
  for (let guard = 0; guard < 20; guard++) {
    const at: string | null = cursor;
    const batch: BatchOutcome = await t.run(
      async (ctx): Promise<BatchOutcome> =>
        backfillAuctionLotCountsHandler(ctx, { cursor: at })
    );
    processed += batch.processed;
    updated += batch.updated;
    if (batch.isDone) break;
    cursor = batch.continueCursor;
  }
  return { processed, updated };
}

describe("per-sale visible lot counter", () => {
  it("repairs duplicate projections during a real bulk status update", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const lotId = await insertLot(t, world, {
      status: "approved",
      auctionId: world.auctionA,
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 2; i++)
        await ctx.db.insert("browseProjection", {
          lotId,
          saleId: world.auctionB,
          startsAt: 1,
          closesAt: 2,
        });
    });
    await asAdmin(t).mutation(api.auctions.bulkUpdateLots, {
      lotIds: [lotId],
      updates: { status: "assigned" },
    });
    expect(
      await t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toMatchObject([{ lotId, saleId: world.auctionA }]);
  });

  it("repairs duplicate projections during a single admin status update", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const lotId = await insertLot(t, world, {
      status: "approved",
      auctionId: world.auctionA,
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 2; i++)
        await ctx.db.insert("browseProjection", {
          lotId,
          saleId: world.auctionB,
          startsAt: 1,
          closesAt: 2,
        });
    });
    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: { status: "assigned" },
    });
    expect(
      await t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toMatchObject([{ lotId, saleId: world.auctionA }]);
  });

  it("unhides a pending lot before projecting its assigned status", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const lotId = await insertLot(t, world, {
      status: "pending_review",
      auctionId: world.auctionA,
      hidden: true,
    });
    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: { status: "assigned" },
    });
    const state = await t.run(async (ctx) => ({
      lot: await ctx.db.get("lots", lotId),
      rows: await ctx.db.query("browseProjection").collect(),
    }));
    expect(state.lot).toMatchObject({
      status: "assigned",
      hiddenByFlags: false,
    });
    expect(state.rows).toMatchObject([{ lotId, saleId: world.auctionA }]);
  });

  it("keeps a populated 50-lot bulk status update within transaction headroom", async () => {
    const t = convexTest({ schema, modules, transactionLimits: true });
    const world = await seedWorld(t);
    const lotIds: Id<"lots">[] = [];
    for (let i = 0; i < 50; i++)
      lotIds.push(
        await insertLot(t, world, {
          status: "assigned",
          auctionId: world.auctionA,
        })
      );
    await t.run(async (ctx) => {
      const sale = await ctx.db.get("auctions", world.auctionA);
      if (!sale) throw new Error("Missing sale");
      for (const lotId of lotIds)
        for (let i = 0; i < 2; i++)
          await ctx.db.insert("browseProjection", {
            lotId,
            saleId: sale._id,
            startsAt: sale.startTime,
            closesAt: sale.endTime,
          });
    });
    const { result, used } = await asAdmin(t).run(async (ctx) => {
      const outcome = await ctx.runMutation(api.auctions.bulkUpdateLots, {
        lotIds,
        updates: { status: "rejected" },
      });
      return { result: outcome, used: await ctx.meta.getTransactionMetrics() };
    });
    expect(result.updated).toHaveLength(50);
    expect(result.skipped).toEqual([]);
    for (const metric of Object.values(used))
      expect(metric.used).toBeLessThan((metric.used + metric.remaining) * 0.75);
    expect(
      await t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toEqual([]);
  });
  it("keeps the dormant projection aligned with single and bulk admin status edits", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const a = await insertLot(t, world, {
      status: "approved",
      auctionId: world.auctionA,
    });
    const b = await insertLot(t, world, {
      status: "approved",
      auctionId: world.auctionA,
    });
    const rows = () =>
      t.run((ctx) => ctx.db.query("browseProjection").collect());

    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId: a,
      updates: { status: "assigned" },
    });
    expect(await rows()).toMatchObject([{ lotId: a, saleId: world.auctionA }]);
    await asAdmin(t).mutation(api.auctions.bulkUpdateLots, {
      lotIds: [a, b],
      updates: { status: "assigned" },
    });
    expect((await rows()).map((row) => row.lotId).sort()).toEqual(
      [a, b].sort()
    );
    await asAdmin(t).mutation(api.auctions.bulkUpdateLots, {
      lotIds: [a, b],
      updates: { status: "rejected" },
    });
    expect(await rows()).toEqual([]);
  });

  it("leaves skipped and unauthorized status changes untouched and tolerates retries", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const lotId = await insertLot(t, world, {
      status: "approved",
      auctionId: world.auctionA,
    });
    const update = () =>
      asAdmin(t).mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "assigned" },
      });
    await expect(
      t.mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "assigned" },
      })
    ).rejects.toThrow();
    expect(
      await t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toEqual([]);
    await update();
    await update();
    const before = await t.run((ctx) =>
      ctx.db.query("browseProjection").collect()
    );
    expect(before).toHaveLength(1);
    const result = await asAdmin(t).mutation(api.auctions.bulkUpdateLots, {
      lotIds: [lotId],
      updates: { status: "sold" },
    });
    expect(result.skipped).toEqual([lotId]);
    expect(
      await t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toEqual(before);
  });

  it("allows a source update when duplicates exceed the repair bound", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const lotId = await insertLot(t, world, {
      status: "approved",
      auctionId: world.auctionA,
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 3; i++) {
        await ctx.db.insert("browseProjection", {
          lotId,
          saleId: world.auctionA,
          startsAt: 1,
          closesAt: 2,
        });
      }
    });
    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: { status: "assigned" },
    });
    expect((await t.run((ctx) => ctx.db.get("lots", lotId)))?.status).toBe(
      "assigned"
    );
    expect(
      await t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toHaveLength(3);
  });

  it("continues a bulk edit when a later projection exceeds the repair bound", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const first = await insertLot(t, world, {
      status: "approved",
      auctionId: world.auctionA,
    });
    const second = await insertLot(t, world, {
      status: "approved",
      auctionId: world.auctionA,
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 3; i++) {
        await ctx.db.insert("browseProjection", {
          lotId: second,
          saleId: world.auctionA,
          startsAt: 1,
          closesAt: 2,
        });
      }
    });
    await asAdmin(t).mutation(api.auctions.bulkUpdateLots, {
      lotIds: [first, second],
      updates: { status: "assigned" },
    });
    const state = await t.run(async (ctx) => ({
      first: await ctx.db.get("lots", first),
      second: await ctx.db.get("lots", second),
      projections: await ctx.db.query("browseProjection").collect(),
    }));
    expect(state.first?.status).toBe("assigned");
    expect(state.second?.status).toBe("assigned");
    expect(
      state.projections.filter((row) => row.lotId === second)
    ).toHaveLength(3);
    expect(state.projections.filter((row) => row.lotId === first)).toHaveLength(
      1
    );
  });

  it("keeps one projection when independent admin updates overlap", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const lotId = await insertLot(t, world, {
      status: "approved",
      auctionId: world.auctionA,
    });
    await Promise.all([
      asAdmin(t).mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "assigned" },
      }),
      asAdmin(t).mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "assigned" },
      }),
    ]);
    expect(
      await t.run((ctx) => ctx.db.query("browseProjection").collect())
    ).toMatchObject([{ lotId, saleId: world.auctionA }]);
  });
  it("counts up on assign and down on unassign, per sale", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const [l1, l2, other] = await Promise.all([
      insertLot(t, world, { status: "approved" }),
      insertLot(t, world, { status: "approved" }),
      insertLot(t, world, { status: "approved" }),
    ]);
    // The counter also tracks hidden-from-marketplace draft assignments.
    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", world.auctionA, { status: "draft" });
      await ctx.db.patch("auctions", world.auctionB, { status: "draft" });
    });
    const assign = (lotId: Id<"lots">, auctionId: Id<"auctions">) =>
      asAdmin(t).mutation(
        api.auctions.mutations.assignment.assignLotToAuction,
        { lotId, auctionId }
      );

    await assign(l1, world.auctionA);
    await assign(l2, world.auctionA);
    await assign(other, world.auctionB);
    expect(await counterOf(t, world.auctionA)).toBe(2);
    expect(await counterOf(t, world.auctionB)).toBe(1);

    await asAdmin(t).mutation(api.auctions.mutations.assignment.unassignLot, {
      lotId: l1,
    });
    expect(await counterOf(t, world.auctionA)).toBe(1);
    expect(await counterOf(t, world.auctionB)).toBe(1);
  });

  it("keeps a sold lot counted and drops an unsold one that leaves the sale", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const sold = await insertLot(t, world, {
      status: "assigned",
      auctionId: world.auctionA,
    });
    const unsold = await insertLot(t, world, {
      status: "assigned",
      auctionId: world.auctionA,
    });
    await runBackfill(t);
    expect(await counterOf(t, world.auctionA)).toBe(2);

    // A real winning bid above the reserve settles the first lot as sold.
    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId: sold,
        bidderId: "user_buyer",
        amount: 500,
        timestamp: Date.now(),
        status: "valid",
      });
    });
    await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", sold);
      if (!lot) throw new Error("lot missing");
      expect(await settleLot(ctx, lot, Date.now())).toBe("sold");
    });
    expect(await counterOf(t, world.auctionA)).toBe(2);

    // No bids: unsold, returned to the pool with its sale cleared.
    await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", unsold);
      if (!lot) throw new Error("lot missing");
      expect(await settleLot(ctx, lot, Date.now())).toBe("unsold");
    });
    expect(await counterOf(t, world.auctionA)).toBe(1);
  });

  describe("under consideration", () => {
    // Live counter and a from-scratch recount must always agree.
    const expectCounts = async (
      t: TestContext,
      auctionId: Id<"auctions">,
      expected: number
    ) => {
      expect(await counterOf(t, auctionId)).toBe(expected);
      const recount = await t.run(async (ctx) =>
        recountAuctionLots(ctx, auctionId)
      );
      expect(recount).toBe(expected);
    };

    // A sale of three lots, one of which closes under its reserve.
    const setup = async () => {
      const t = createTestContext();
      const world = await seedWorld(t);
      const lots: Id<"lots">[] = [];
      for (let i = 0; i < 3; i++) {
        lots.push(
          await insertLot(t, world, {
            status: "assigned",
            auctionId: world.auctionA,
          })
        );
      }
      await runBackfill(t);
      await expectCounts(t, world.auctionA, 3);
      const target = lots[0];
      await t.run(async (ctx) => {
        await ctx.db.insert("bids", {
          lotId: target,
          bidderId: "user_buyer",
          amount: 50,
          timestamp: Date.now(),
          status: "valid",
        });
        const lot = await ctx.db.get("lots", target);
        if (!lot) throw new Error("lot missing");
        await settleLot(ctx, lot, Date.now());
      });
      return { t, world, target };
    };

    const resolve = (
      t: TestContext,
      lotId: Id<"lots">,
      outcome: "accepted" | "declined" | "expired"
    ) =>
      t.run(async (ctx) =>
        resolveConsideration(
          ctx,
          lotId,
          outcome,
          { kind: "system" },
          Date.now()
        )
      );

    it("keeps the sale count while a lot is under consideration", async () => {
      const { t, world, target } = await setup();
      const status = await t.run(
        async (ctx) => (await ctx.db.get("lots", target))?.status
      );
      expect(status).toBe("under_consideration");
      await expectCounts(t, world.auctionA, 3);
    });

    it("keeps the count when the seller accepts", async () => {
      const { t, world, target } = await setup();
      expect(await resolve(t, target, "accepted")).toBe("sold");
      await expectCounts(t, world.auctionA, 3);
    });

    it.each(["declined", "expired"] as const)(
      "drops the count by one when the lot is %s",
      async (outcome) => {
        const { t, world, target } = await setup();
        expect(await resolve(t, target, outcome)).toBe("unsold");
        await expectCounts(t, world.auctionA, 2);
      }
    );
  });

  it("follows admin status edits, single and bulk, and recounts a missing counter", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const a = await insertLot(t, world, {
      status: "approved",
      auctionId: world.auctionA,
    });
    const b = await insertLot(t, world, {
      status: "approved",
      auctionId: world.auctionA,
    });
    // No counter row yet: the first change recounts from the table.
    expect(await counterOf(t, world.auctionA)).toBeNull();

    await asAdmin(t).mutation(api.auctions.adminUpdateLot, {
      lotId: a,
      updates: { status: "assigned" },
    });
    expect(await counterOf(t, world.auctionA)).toBe(1);

    // Setting a lot to sold by hand is refused (lots sell only by closing or a
    // seller's accept): the bulk call skips both and the count stays.
    const sold = await asAdmin(t).mutation(api.auctions.bulkUpdateLots, {
      lotIds: [a, b],
      updates: { status: "sold" },
    });
    expect(sold.updated).toEqual([]);
    await asAdmin(t).mutation(api.auctions.bulkUpdateLots, {
      lotIds: [a, b],
      updates: { status: "unsold" },
    });
    expect(await counterOf(t, world.auctionA)).toBe(2);

    await asAdmin(t).mutation(api.auctions.bulkUpdateLots, {
      lotIds: [a, b],
      updates: { status: "rejected" },
    });
    expect(await counterOf(t, world.auctionA)).toBe(0);
  });

  it("moves a lot's count between sales and handles insert and delete", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    await runBackfill(t);

    await t.run(async (ctx) => {
      const inA = { status: "assigned", auctionId: world.auctionA } as const;
      const inB = { status: "assigned", auctionId: world.auctionB } as const;
      await syncAuctionLotCount(ctx, null, inA);
      await syncAuctionLotCount(ctx, null, inA);
      await syncAuctionLotCount(ctx, inA, inB);
      // A hidden lot never counts.
      await syncAuctionLotCount(ctx, null, { ...inA, hiddenByFlags: true });
      // Same sale, still counted: nothing changes.
      await syncAuctionLotCount(ctx, inA, { ...inA, status: "sold" });
      await syncAuctionLotCount(ctx, inB, null);
    });
    expect(await counterOf(t, world.auctionA)).toBe(1);
    expect(await counterOf(t, world.auctionB)).toBe(0);
  });

  it("never lets a counter go below zero", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    await runBackfill(t);
    await t.run(async (ctx) => {
      await syncAuctionLotCount(
        ctx,
        { status: "assigned", auctionId: world.auctionA },
        null
      );
    });
    expect(await counterOf(t, world.auctionA)).toBe(0);
  });
});

describe("backfillAuctionLotCounts", () => {
  it("counts assigned, sold and unsold lots, skips hidden and other states, and is idempotent", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const inA = (status: LotStatus, hidden?: boolean) =>
      insertLot(t, world, { status, auctionId: world.auctionA, hidden });
    await Promise.all([
      inA("assigned"),
      inA("assigned"),
      inA("sold"),
      inA("unsold"),
      inA("assigned", true),
      inA("approved"),
      inA("rejected"),
      insertLot(t, world, { status: "assigned", auctionId: world.auctionB }),
      insertLot(t, world, { status: "approved" }),
    ]);

    const first = await runBackfill(t);
    expect(first).toEqual({ processed: 2, updated: 2 });
    expect(await counterOf(t, world.auctionA)).toBe(4);
    expect(await counterOf(t, world.auctionB)).toBe(1);

    const second = await runBackfill(t);
    expect(second).toEqual({ processed: 2, updated: 0 });
  });

  it("repairs a drifted counter", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    await insertLot(t, world, {
      status: "assigned",
      auctionId: world.auctionA,
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("counters", {
        name: auctionLotCounterName(world.auctionA),
        total: 40,
        active: 0,
        pending: 0,
        verified: 0,
        open: 0,
        resolved: 0,
        draft: 0,
        salesVolume: 0,
        soldCount: 0,
        buyerTotal: 0,
        sellerTotal: 0,
        updatedAt: Date.now(),
      });
    });
    await runBackfill(t);
    expect(await counterOf(t, world.auctionA)).toBe(1);
  });
});

describe("exact lot counts in the public reads", () => {
  it("shows the exact count past the summary cap once the counter exists", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const total = AUCTION_SUMMARY_LOT_CAP + 62; // 82, as on the live sale
    await Promise.all(
      Array.from({ length: total }, () =>
        insertLot(t, world, { status: "assigned", auctionId: world.auctionA })
      )
    );
    const listing = () =>
      t.query(api.auctions.getPublishedAuctions, {
        paginationOpts: { numItems: 10, cursor: null },
        status: "active",
      });
    const sale = async () =>
      (await listing()).page.find((a) => a._id === world.auctionA);

    // Before the backfill the capped read is the fallback.
    expect(await sale()).toMatchObject({
      lotCount: AUCTION_SUMMARY_LOT_CAP,
      lotCountCapped: true,
    });

    await runBackfill(t);
    expect(await sale()).toMatchObject({
      lotCount: total,
      lotCountCapped: false,
    });

    const facets = await t.query(api.auctions.getEventFacets, {
      auctionId: world.auctionA,
    });
    expect(facets).toMatchObject({ total, capped: false });
  });

  it("does not expose a draft sale's lot count through the public facets", async () => {
    const t = createTestContext();
    const world = await seedWorld(t);
    const draft = await t.run(async (ctx) =>
      ctx.db.insert("auctions", {
        title: "Draft sale",
        status: "draft",
        startTime: Date.now() + 60_000,
        endTime: Date.now() + 600_000,
        createdBy: ADMIN,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
    );
    await insertLot(t, world, { status: "assigned", auctionId: draft });
    await runBackfill(t);
    expect(await counterOf(t, draft)).toBe(1);

    const facets = await t.query(api.auctions.getEventFacets, {
      auctionId: draft,
    });
    expect(facets).toMatchObject({ total: 0 });
  });
});
