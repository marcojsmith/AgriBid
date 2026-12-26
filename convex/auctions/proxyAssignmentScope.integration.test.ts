/// <reference types="vite/client" />

/**
 * A standing proxy bid belongs to the sale assignment it was given in. After a
 * lot is unsold and reassigned, the old instruction must never bid for its
 * owner in the new sale. Runs the real mutations against an in-memory backend.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const globbedModules = import.meta.glob("../**/*.*s");
const modules: Record<string, () => Promise<unknown>> = Object.fromEntries(
  Object.entries(globbedModules).map(([path, load]) => [
    path.startsWith("./") ? `../auctions/${path.slice(2)}` : path,
    load,
  ])
);

const ADMIN = "user_admin";
const SELLER = "user_seller";
const BOB = "user_bob";
const CAROL = "user_carol";
const DAVE = "user_dave";
const MINUTE = 60_000;
const START_PRICE = 100;
const MIN_INCREMENT = 10;
/** Above the opening bid, so the reserve is not met and the lot goes to consideration. */
const RESERVE = 5_000;

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

/**
 * Seeds admin, seller and three eligible buyers, plus two draft sales.
 *
 * @param t - Test context
 * @returns The two draft sale ids
 */
async function seedWorld(t: Ctx) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const users: [string, "admin" | "seller" | "buyer"][] = [
      [ADMIN, "admin"],
      [SELLER, "seller"],
      [BOB, "buyer"],
      [CAROL, "buyer"],
      [DAVE, "buyer"],
    ];
    for (const [userId, role] of users) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: true,
        kycStatus: "verified",
        createdAt: now,
        updatedAt: now,
      });
      if (role === "buyer") {
        await ctx.db.insert("registrationDeposits", {
          userId,
          reference: `AB-${userId.slice(-5).toUpperCase()}`,
          status: "received",
          amount: 5000,
          receivedAt: now,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    const firstSale = await ctx.db.insert("auctions", {
      title: "First sale",
      status: "draft",
      startTime: now - 10 * MINUTE,
      endTime: now + 60 * MINUTE,
      createdBy: ADMIN,
      createdAt: now,
      updatedAt: now,
    });
    const secondSale = await ctx.db.insert("auctions", {
      title: "Second sale",
      status: "draft",
      startTime: now - 10 * MINUTE,
      endTime: now + 120 * MINUTE,
      createdBy: ADMIN,
      createdAt: now,
      updatedAt: now,
    });
    return { firstSale, secondSale };
  });
}

type World = Awaited<ReturnType<typeof seedWorld>>;

/**
 * Inserts an approved lot that an admin can assign.
 *
 * @param t - Test context
 * @returns The lot id
 */
async function createApprovedLot(t: Ctx): Promise<Id<"lots">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("lots", {
      title: "John Deere 8R",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 1000,
      location: "Wolmaransstad",
      reservePrice: RESERVE,
      startingPrice: START_PRICE,
      currentPrice: START_PRICE,
      minIncrement: MIN_INCREMENT,
      sellerId: SELLER,
      status: "approved",
      images: [],
    })
  );
}

/**
 * Assigns the lot to a draft sale as admin, then publishes that sale.
 *
 * @param t - Test context
 * @param lotId - The approved lot
 * @param auctionId - The draft sale to assign it to
 */
async function assignAndPublish(
  t: Ctx,
  lotId: Id<"lots">,
  auctionId: Id<"auctions">
): Promise<void> {
  await t
    .withIdentity({ subject: ADMIN })
    .mutation(api.auctions.mutations.assignment.assignLotToAuction, {
      lotId,
      auctionId,
    });
  await t.run(async (ctx) => {
    await ctx.db.patch("auctions", auctionId, { status: "published" });
  });
}

/**
 * Places a bid as `subject`, optionally with a standing proxy maximum.
 *
 * @param t - Test context
 * @param subject - The bidder's user id
 * @param lotId - The lot
 * @param amount - The bid amount
 * @param maxBid - The proxy maximum, when the bidder sets one
 */
async function placeBid(
  t: Ctx,
  subject: string,
  lotId: Id<"lots">,
  amount: number,
  maxBid?: number
): Promise<void> {
  await t.run(async (ctx) => {
    const cooldown = await ctx.db
      .query("bidCooldowns")
      .withIndex("by_userId", (q) => q.eq("userId", subject))
      .first();
    if (cooldown) await ctx.db.delete("bidCooldowns", cooldown._id);
  });
  await t
    .withIdentity({ subject })
    .mutation(api.auctions.mutations.bidding.placeBid, {
      lotId,
      amount,
      maxBid,
    });
}

/**
 * Ends the first sale with Bob's bid below reserve, then the seller declines,
 * which leaves the lot unsold and back in the approved pool.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @param auctionId - The sale it is in
 */
async function endAsUnsold(
  t: Ctx,
  lotId: Id<"lots">,
  auctionId: Id<"auctions">
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.patch("auctions", auctionId, { endTime: Date.now() - 1 });
    await ctx.db.patch("lots", lotId, { extendedEndTime: undefined });
  });
  await t.mutation(internal.auctions.internal.settleExpiredLots, {});
  await t
    .withIdentity({ subject: SELLER })
    .mutation(api.auctions.declineTopBid, { lotId });
  const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
  if (lot?.status !== "unsold") {
    throw new Error(
      `Expected the lot to be unsold, found ${lot?.status ?? "none"}`
    );
  }
}

/**
 * Reads the lot and every bid on it.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @returns The lot and its bids
 */
async function read(t: Ctx, lotId: Id<"lots">) {
  return await t.run(async (ctx) => ({
    lot: await ctx.db.get("lots", lotId),
    bids: await ctx.db
      .query("bids")
      .withIndex("by_lot", (q) => q.eq("lotId", lotId))
      .collect(),
  }));
}

describe("standing proxy bids and sale assignments", () => {
  it("never lets a proxy from an earlier sale bid after unsold and reassignment", async () => {
    const t = makeContext();
    const world: World = await seedWorld(t);
    const lotId = await createApprovedLot(t);
    await assignAndPublish(t, lotId, world.firstSale);
    await placeBid(t, BOB, lotId, START_PRICE + MIN_INCREMENT, 1000);
    await endAsUnsold(t, lotId, world.firstSale);

    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "approved" },
      });
    await assignAndPublish(t, lotId, world.secondSale);
    await placeBid(t, CAROL, lotId, START_PRICE + 2 * MIN_INCREMENT);

    const { lot, bids } = await read(t, lotId);
    expect(lot).toMatchObject({
      winnerId: CAROL,
      currentPrice: START_PRICE + 2 * MIN_INCREMENT,
    });
    const newSaleBids = bids.filter(
      (bid) => bid.saleAssignedAt === lot?.saleAssignedAt
    );
    expect(newSaleBids.map((bid) => bid.bidderId)).toEqual([CAROL]);
  });

  it("ignores an untagged proxy row left over on a reassigned lot", async () => {
    const t = makeContext();
    const world: World = await seedWorld(t);
    const lotId = await createApprovedLot(t);
    await assignAndPublish(t, lotId, world.firstSale);
    // A row written before proxies were tagged with their sale assignment.
    await t.run(async (ctx) => {
      await ctx.db.insert("proxy_bids", {
        lotId,
        bidderId: DAVE,
        maxBid: 1000,
        updatedAt: Date.now() - MINUTE,
      });
    });

    await placeBid(t, CAROL, lotId, START_PRICE + MIN_INCREMENT);

    const { lot } = await read(t, lotId);
    expect(lot?.winnerId).toBe(CAROL);
    expect(lot?.currentPrice).toBe(START_PRICE + MIN_INCREMENT);
  });

  it("keeps an unstamped proxy written during the live assignment working", async () => {
    const t = makeContext();
    const world: World = await seedWorld(t);
    const lotId = await createApprovedLot(t);
    await assignAndPublish(t, lotId, world.firstSale);
    // Written before proxies were stamped, but during this live assignment.
    await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", lotId);
      await ctx.db.insert("proxy_bids", {
        lotId,
        bidderId: DAVE,
        maxBid: 500,
        updatedAt: (lot?.saleAssignedAt ?? 0) + 1,
      });
    });

    await placeBid(t, CAROL, lotId, START_PRICE + MIN_INCREMENT);

    const { lot } = await read(t, lotId);
    expect(lot?.winnerId).toBe(DAVE);
    expect(lot?.currentPrice).toBe(START_PRICE + 2 * MIN_INCREMENT);
  });

  it("hides a proxy from an earlier sale and replaces it with one tagged to the new sale", async () => {
    const t = makeContext();
    const world: World = await seedWorld(t);
    const lotId = await createApprovedLot(t);
    await assignAndPublish(t, lotId, world.firstSale);
    await placeBid(t, BOB, lotId, START_PRICE + MIN_INCREMENT, 1000);
    await endAsUnsold(t, lotId, world.firstSale);
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "approved" },
      });
    await assignAndPublish(t, lotId, world.secondSale);

    const stale = await t
      .withIdentity({ subject: BOB })
      .query(api.auctions.getMyProxyBid, { lotId });
    expect(stale).toBeNull();

    await placeBid(t, BOB, lotId, START_PRICE + 2 * MIN_INCREMENT, 300);

    const { lot } = await read(t, lotId);
    const rows = await t.run(async (ctx) =>
      ctx.db
        .query("proxy_bids")
        .withIndex("by_lot", (q) => q.eq("lotId", lotId))
        .collect()
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      bidderId: BOB,
      maxBid: 300,
      saleAssignedAt: lot?.saleAssignedAt,
    });
  });
});

/**
 * Inserts proxy rows written before proxies were stamped with their assignment.
 *
 * @param t - Test context
 * @param lotId - The lot the rows belong to
 * @param rows - Bidder, maximum and write time for each row
 */
async function insertUnstampedProxies(
  t: Ctx,
  lotId: Id<"lots">,
  rows: { bidderId: string; maxBid: number; updatedAt: number }[]
): Promise<void> {
  await t.run(async (ctx) => {
    for (const row of rows) {
      await ctx.db.insert("proxy_bids", { lotId, ...row });
    }
  });
}

/**
 * Reads the lot's current assignment stamp, failing if the lot is unstamped.
 *
 * @param t - Test context
 * @param lotId - The assigned lot
 * @returns The lot's `saleAssignedAt`
 */
async function currentAssignment(t: Ctx, lotId: Id<"lots">): Promise<number> {
  const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
  if (lot?.saleAssignedAt === undefined) {
    throw new Error("Expected the lot to be stamped with its assignment");
  }
  return lot.saleAssignedAt;
}

/**
 * Reads every proxy row on the lot.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @returns The proxy rows
 */
async function proxyRows(t: Ctx, lotId: Id<"lots">) {
  return await t.run(async (ctx) =>
    ctx.db
      .query("proxy_bids")
      .withIndex("by_lot", (q) => q.eq("lotId", lotId))
      .collect()
  );
}

describe("unstamped proxy rows on a stamped lot", () => {
  it("ranks a valid unstamped proxy below eleven stale higher rows", async () => {
    const t = makeContext();
    const world: World = await seedWorld(t);
    const lotId = await createApprovedLot(t);
    await assignAndPublish(t, lotId, world.firstSale);
    const stamp = await currentAssignment(t, lotId);
    const stale = Array.from({ length: 11 }, (_, index) => ({
      bidderId: `user_stale_${String(index)}`,
      maxBid: 5000 + index,
      updatedAt: stamp - MINUTE,
    }));
    await insertUnstampedProxies(t, lotId, [
      ...stale,
      { bidderId: DAVE, maxBid: 300, updatedAt: stamp + 1 },
    ]);

    await placeBid(t, CAROL, lotId, START_PRICE + MIN_INCREMENT);

    const { lot } = await read(t, lotId);
    expect(lot?.winnerId).toBe(DAVE);
    expect(lot?.currentPrice).toBe(START_PRICE + 2 * MIN_INCREMENT);
  });

  it("still ranks when there are exactly 100 unstamped rows", async () => {
    const t = makeContext();
    const world: World = await seedWorld(t);
    const lotId = await createApprovedLot(t);
    await assignAndPublish(t, lotId, world.firstSale);
    const stamp = await currentAssignment(t, lotId);
    const stale = Array.from({ length: 99 }, (_, index) => ({
      bidderId: `user_stale_${String(index)}`,
      maxBid: 5000 + index,
      updatedAt: stamp - MINUTE,
    }));
    await insertUnstampedProxies(t, lotId, [
      ...stale,
      { bidderId: DAVE, maxBid: 300, updatedAt: stamp + 1 },
    ]);

    await placeBid(t, CAROL, lotId, START_PRICE + MIN_INCREMENT);

    const { lot } = await read(t, lotId);
    expect(lot?.winnerId).toBe(DAVE);
  });

  it("refuses the bid, changing nothing, when more than 100 unstamped rows overflow", async () => {
    const t = makeContext();
    const world: World = await seedWorld(t);
    const lotId = await createApprovedLot(t);
    await assignAndPublish(t, lotId, world.firstSale);
    const stamp = await currentAssignment(t, lotId);
    const overflow = Array.from({ length: 101 }, (_, index) => ({
      bidderId: `user_overflow_${String(index)}`,
      maxBid: 5000 + index,
      updatedAt: stamp - MINUTE,
    }));
    await insertUnstampedProxies(t, lotId, overflow);

    await expect(
      placeBid(t, CAROL, lotId, START_PRICE + MIN_INCREMENT)
    ).rejects.toThrow(/more than 100 proxy instructions[\s\S]*admin/);

    const { lot, bids } = await read(t, lotId);
    expect(bids).toHaveLength(0);
    expect(lot?.currentPrice).toBe(START_PRICE);
    expect(lot?.winnerId).toBeUndefined();
  });
});

describe("assigning a lot clears older unstamped proxy rows", () => {
  it("deletes the lot's unstamped rows as it is assigned", async () => {
    const t = makeContext();
    const world: World = await seedWorld(t);
    const lotId = await createApprovedLot(t);
    await insertUnstampedProxies(t, lotId, [
      { bidderId: BOB, maxBid: 500, updatedAt: Date.now() - MINUTE },
      { bidderId: CAROL, maxBid: 600, updatedAt: Date.now() - MINUTE },
      { bidderId: DAVE, maxBid: 700, updatedAt: Date.now() - MINUTE },
    ]);

    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.auctions.mutations.assignment.assignLotToAuction, {
        lotId,
        auctionId: world.firstSale,
      });

    expect(await proxyRows(t, lotId)).toHaveLength(0);
    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(lot).toMatchObject({
      status: "assigned",
      auctionId: world.firstSale,
    });
  });

  it("assigns nothing and deletes nothing when more than 100 unstamped rows overflow", async () => {
    const t = makeContext();
    const world: World = await seedWorld(t);
    const lotId = await createApprovedLot(t);
    const overflow = Array.from({ length: 101 }, (_, index) => ({
      bidderId: `user_overflow_${String(index)}`,
      maxBid: 5000 + index,
      updatedAt: Date.now() - MINUTE,
    }));
    await insertUnstampedProxies(t, lotId, overflow);

    await expect(
      t
        .withIdentity({ subject: ADMIN })
        .mutation(api.auctions.mutations.assignment.assignLotToAuction, {
          lotId,
          auctionId: world.firstSale,
        })
    ).rejects.toThrow(/more than 100 proxy instructions/);

    expect(await proxyRows(t, lotId)).toHaveLength(101);
    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(lot).toMatchObject({ status: "approved" });
    expect(lot?.auctionId).toBeUndefined();
  });
});

describe("re-arming a proxy from an earlier sale", () => {
  it("replaces the old row, so an earlier arm in this sale wins the tie", async () => {
    const t = makeContext();
    const world: World = await seedWorld(t);
    const lotId = await createApprovedLot(t);
    // BOB's instruction from the first sale, written before CAROL's arm below.
    await assignAndPublish(t, lotId, world.firstSale);
    await placeBid(t, BOB, lotId, START_PRICE + MIN_INCREMENT, 1000);
    await endAsUnsold(t, lotId, world.firstSale);
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "approved" },
      });
    await assignAndPublish(t, lotId, world.secondSale);
    const [oldRow] = await proxyRows(t, lotId);
    const TIE_MAX = 50_000;

    // CAROL arms first in this sale; DAVE then bids; BOB re-arms the same max.
    await placeBid(t, CAROL, lotId, START_PRICE + 2 * MIN_INCREMENT, TIE_MAX);
    await placeBid(t, DAVE, lotId, START_PRICE + 3 * MIN_INCREMENT);
    await placeBid(t, BOB, lotId, START_PRICE + 5 * MIN_INCREMENT, TIE_MAX);

    const { lot } = await read(t, lotId);
    expect(lot).toMatchObject({ winnerId: CAROL, currentPrice: TIE_MAX });
    const bobRows = (await proxyRows(t, lotId)).filter(
      (row) => row.bidderId === BOB
    );
    expect(bobRows).toHaveLength(1);
    expect(bobRows[0]).toMatchObject({
      maxBid: TIE_MAX,
      saleAssignedAt: lot?.saleAssignedAt,
    });
    expect(bobRows[0]?._id).not.toBe(oldRow._id);
  });
});

describe("a relisted lot starts afresh", () => {
  /**
   * Bob takes the lot to R2 000 below reserve in the first sale, the seller
   * declines, and an admin lists it again in the second sale.
   *
   * @param t - Test context
   * @returns The relisted lot's id
   */
  async function relist(t: Ctx): Promise<Id<"lots">> {
    const world: World = await seedWorld(t);
    const lotId = await createApprovedLot(t);
    await assignAndPublish(t, lotId, world.firstSale);
    await placeBid(t, BOB, lotId, 2000);
    await endAsUnsold(t, lotId, world.firstSale);
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "approved" },
      });
    await assignAndPublish(t, lotId, world.secondSale);
    return lotId;
  }

  const bidCount = async (t: Ctx, lotId: Id<"lots">) =>
    (await t.query(api.auctions.getLotById, { lotId }))?.bidCount;

  it("at its starting price, with no bids and no leader", async () => {
    const t = makeContext();
    const lotId = await relist(t);

    expect(await t.query(api.auctions.getLotById, { lotId })).toMatchObject({
      currentPrice: START_PRICE,
      bidCount: 0,
      reserveState: "applies",
    });
    expect(await t.query(api.auctions.getLotBidHistory, { lotId })).toEqual({
      bids: [],
      total: 0,
      hasMore: false,
    });
    expect((await read(t, lotId)).lot?.winnerId ?? null).toBeNull();
  });

  it("and can be taken out of the new sale until someone bids in it", async () => {
    const t = makeContext();
    const lotId = await relist(t);
    const admin = t.withIdentity({ subject: ADMIN });
    const auctionId = (await read(t, lotId)).lot?.auctionId;
    if (!auctionId) throw new Error("The lot is not in a sale");
    const remove = () =>
      admin.mutation(api.auctions.mutations.assignment.unassignLot, { lotId });
    const shownWithBids = async () =>
      (
        await admin.query(api.auctions.queries.saleBuilder.getSaleBuilder, {
          auctionId,
        })
      )?.lots.map((lot) => lot.hasBids);

    expect(await shownWithBids()).toEqual([false]);
    await remove();
    const removed = await read(t, lotId);
    expect(removed.lot).toMatchObject({ status: "approved" });
    // The stamp stays, so Bob's earlier bid does not count again.
    expect(removed.lot?.saleAssignedAt).toBeDefined();

    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", auctionId, { status: "draft" });
    });
    await assignAndPublish(t, lotId, auctionId);
    expect(await bidCount(t, lotId)).toBe(0);
    await placeBid(t, CAROL, lotId, START_PRICE);
    expect(await shownWithBids()).toEqual([true]);
    await expect(remove()).rejects.toThrow("A lot with bids cannot be removed");
  });

  it("so the first new bid may be the starting price", async () => {
    const t = makeContext();
    const lotId = await relist(t);

    await placeBid(t, CAROL, lotId, START_PRICE);

    const history = await t.query(api.auctions.getLotBidHistory, { lotId });
    expect(history.bids.map((bid) => bid.amount)).toEqual([START_PRICE]);
    expect(await bidCount(t, lotId)).toBe(1);
    expect((await read(t, lotId)).lot).toMatchObject({
      currentPrice: START_PRICE,
      winnerId: CAROL,
    });
  });

  it("and is in My bids only for those who bid in this sale", async () => {
    const t = makeContext();
    const lotId = await relist(t);
    await placeBid(t, CAROL, lotId, START_PRICE);
    const overview = (subject: string) =>
      t.withIdentity({ subject }).query(api.auctions.getMyBidsOverview, {});

    expect((await overview(CAROL)).bidding).toMatchObject([
      { _id: lotId, isWinning: true, myHighestBid: START_PRICE },
    ]);
    expect(await overview(BOB)).toMatchObject({
      bidding: [],
      lost: [],
      counts: { bidding: 0, lost: 0 },
    });
  });

  it("and winner sync does not bring back the earlier sale's bidder", async () => {
    const t = makeContext();
    const lotId = await relist(t);
    const sync = () =>
      t.withIdentity({ subject: ADMIN }).mutation(api.admin.syncLotWinners, {});

    await sync();
    expect((await read(t, lotId)).lot?.winnerId ?? null).toBeNull();

    await placeBid(t, CAROL, lotId, START_PRICE);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { winnerId: BOB });
    });
    await sync();
    expect((await read(t, lotId)).lot?.winnerId).toBe(CAROL);
  });

  it("and its bid count ignores the earlier sale when voided or rebuilt", async () => {
    const t = makeContext();
    const lotId = await relist(t);
    await placeBid(t, CAROL, lotId, START_PRICE);

    await t.mutation(internal.migrations.backfillBidCounts, {});
    expect(await bidCount(t, lotId)).toBe(1);

    const old = (await read(t, lotId)).bids.find((b) => b.bidderId === BOB);
    if (!old) throw new Error("Bob's earlier bid is missing");
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.voidBid, { bidId: old._id, reason: "Test" });

    expect(await bidCount(t, lotId)).toBe(1);
    expect((await read(t, lotId)).lot).toMatchObject({
      currentPrice: START_PRICE,
      winnerId: CAROL,
    });
  });
});
