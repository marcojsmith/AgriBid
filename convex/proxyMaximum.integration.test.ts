/// <reference types="vite/client" />

/**
 * A proxy maximum against an in-memory Convex backend (#574): the automatic bid
 * goes up to the maximum even when that is short of a full step, and on a tie at
 * the maximum the earlier bidder leads everywhere the leader is read.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { IncrementBand } from "./lib/increment";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const SELLER = "user_seller";
const ALICE = "user_alice";
const BOB = "user_bob";
const CAROL = "user_carol";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 10:00 SAST, outside quiet hours. */
const DAY_TIME = Date.UTC(2026, 11, 9, 8, 0);
const START = 9000;

/** The same R500 step at these prices, from the lot or from a sale table. */
const SETUPS: {
  name: string;
  minIncrement: number;
  table?: IncrementBand[];
}[] = [
  { name: "the lot's own increment", minIncrement: 500 },
  {
    name: "a sale increment table",
    minIncrement: 50,
    table: [
      { from: 0, increment: 100 },
      { from: START, increment: 500 },
    ],
  },
];

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(DAY_TIME);
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * Seeds the people, an open sale and one open lot at R9 000 with a R500 step.
 *
 * @param t - Test context
 * @param setup - Where the step comes from
 * @param lot - Lot field overrides
 * @param sale - Sale field overrides
 * @returns The sale and lot ids
 */
async function world(
  t: Ctx,
  setup = SETUPS[0],
  lot: Partial<Doc<"lots">> = {},
  sale: Partial<Doc<"auctions">> = {}
): Promise<{ auctionId: Id<"auctions">; lotId: Id<"lots"> }> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const profiles: [string, "buyer" | "seller" | "admin"][] = [
      [ADMIN, "admin"],
      [SELLER, "seller"],
      [ALICE, "buyer"],
      [BOB, "buyer"],
      [CAROL, "buyer"],
    ];
    for (const [userId, role] of profiles) {
      await ctx.db.insert("profiles", {
        userId,
        name: userId,
        role,
        isVerified: true,
        createdAt: now,
        updatedAt: now,
      });
    }
    await ctx.db.insert("settings", {
      key: "deposit_enabled",
      value: false,
      updatedAt: now,
    });
    const auctionId = await ctx.db.insert("auctions", {
      title: "December Sale",
      status: "published",
      startTime: now - HOUR,
      endTime: now + HOUR,
      createdBy: ADMIN,
      createdAt: now,
      updatedAt: now,
      incrementTable: setup.table,
      ...sale,
    });
    const lotId = await ctx.db.insert("lots", {
      title: "John Deere 8R",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 1000,
      location: "Bloemfontein",
      reservePrice: 0,
      startingPrice: START,
      currentPrice: START,
      minIncrement: setup.minIncrement,
      sellerId: SELLER,
      status: "assigned",
      auctionId,
      lotNumber: 1,
      images: { additional: [] },
      createdAt: now,
      ...lot,
    });
    return { auctionId, lotId };
  });
}

/**
 * Places a bid as `subject`, past the per-user cooldown.
 *
 * @param t - Test context
 * @param subject - The bidder
 * @param lotId - The lot
 * @param amount - The bid
 * @param maxBid - The proxy maximum, if any
 * @returns The mutation result
 */
async function bid(
  t: Ctx,
  subject: string,
  lotId: Id<"lots">,
  amount: number,
  maxBid?: number
) {
  vi.setSystemTime(Date.now() + 5000);
  return await as(t, subject).mutation(
    api.auctions.mutations.bidding.placeBid,
    { lotId, amount, maxBid }
  );
}

/**
 * The lot's price and leader.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @returns Price and leader
 */
async function leader(t: Ctx, lotId: Id<"lots">) {
  const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
  return { price: lot?.currentPrice, winner: lot?.winnerId };
}

/**
 * The lot's bids, oldest first.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @returns The bid rows
 */
async function bidRows(t: Ctx, lotId: Id<"lots">): Promise<Doc<"bids">[]> {
  return await t.run(async (ctx) =>
    ctx.db
      .query("bids")
      .withIndex("by_lot", (q) => q.eq("lotId", lotId))
      .collect()
  );
}

/**
 * Who bid what, oldest first.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @returns Bidder and amount pairs
 */
async function history(t: Ctx, lotId: Id<"lots">) {
  return (await bidRows(t, lotId)).map((row) => [row.bidderId, row.amount]);
}

/**
 * A user's in-app notices of one kind.
 *
 * @param t - Test context
 * @param userId - The recipient
 * @param kind - The notice kind
 * @returns The notices
 */
async function notices(t: Ctx, userId: string, kind: string) {
  const rows = await t.run(async (ctx) =>
    ctx.db.query("notifications").collect()
  );
  return rows.filter((row) => row.recipientId === userId && row.kind === kind);
}

/**
 * Alice takes a R10 000 maximum, then Bob bids exactly R10 000.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @returns Bob's mutation result
 */
async function tieAtTenThousand(t: Ctx, lotId: Id<"lots">) {
  await bid(t, ALICE, lotId, START, 10_000);
  return await bid(t, BOB, lotId, 10_000);
}

describe.each(SETUPS)("a proxy maximum with $name", (setup) => {
  it("answers a lower bid with the maximum, short of a full step", async () => {
    const t = makeContext();
    const { lotId } = await world(t, setup);
    await bid(t, ALICE, lotId, START, 10_400);

    const result = await bid(t, BOB, lotId, 10_000);

    expect(result).toMatchObject({ isProxyBid: true, proxyBidActive: false });
    expect(await leader(t, lotId)).toEqual({ price: 10_400, winner: ALICE });
    expect(await history(t, lotId)).toEqual([
      [ALICE, START],
      [BOB, 10_000],
      [ALICE, 10_400],
    ]);
    expect(await notices(t, ALICE, "outbid")).toEqual([]);
  });

  it("gives an exact tie with the maximum to the earlier bidder", async () => {
    const t = makeContext();
    const { lotId } = await world(t, setup);

    const result = await tieAtTenThousand(t, lotId);

    expect(result.isProxyBid).toBe(true);
    expect(await leader(t, lotId)).toEqual({ price: 10_000, winner: ALICE });
    expect(await history(t, lotId)).toEqual([
      [ALICE, START],
      [BOB, 10_000],
      [ALICE, 10_000],
    ]);
  });

  it("leaves a higher manual bid leading, even short of a step over the maximum", async () => {
    const t = makeContext();
    const { lotId } = await world(t, setup);
    await bid(t, ALICE, lotId, START, 10_400);

    await bid(t, BOB, lotId, 10_500);

    expect(await leader(t, lotId)).toEqual({ price: 10_500, winner: BOB });
    expect(await history(t, lotId)).toHaveLength(2);
  });

  it("still asks a manual bid for a full step", async () => {
    const t = makeContext();
    const { lotId } = await world(t, setup);
    await tieAtTenThousand(t, lotId);

    await expect(bid(t, CAROL, lotId, 10_400)).rejects.toThrow(
      "Bid amount must be at least R10500"
    );
  });

  it.each([
    [ALICE, BOB],
    [BOB, ALICE],
  ])("gives equal maximums to %s, who set theirs first", async (one, two) => {
    const t = makeContext();
    const { lotId } = await world(t, setup);
    await bid(t, one, lotId, START, 11_000);

    await bid(t, two, lotId, 9500, 11_000);

    expect(await leader(t, lotId)).toEqual({ price: 11_000, winner: one });
    expect((await history(t, lotId)).slice(-1)).toEqual([[one, 11_000]]);
  });

  it("gives the earlier maximum a tie when the later one bids it outright", async () => {
    const t = makeContext();
    const { lotId } = await world(t, setup);
    await bid(t, ALICE, lotId, START, 11_000);

    await bid(t, BOB, lotId, 11_000, 11_000);

    expect(await leader(t, lotId)).toEqual({ price: 11_000, winner: ALICE });
  });

  it("raises an earlier higher maximum that is short of a step", async () => {
    const t = makeContext();
    const { lotId } = await world(t, setup);
    await bid(t, ALICE, lotId, START, 10_900);

    await bid(t, BOB, lotId, 10_500, 10_700);

    expect(await leader(t, lotId)).toEqual({ price: 10_900, winner: ALICE });
  });

  it("raises a later higher maximum that is short of a step", async () => {
    const t = makeContext();
    const { lotId } = await world(t, setup);
    await t.run(async (ctx) => {
      await ctx.db.insert("watchlist", { userId: ALICE, lotId });
      await ctx.db.insert("settings", {
        key: "watch_alerts_enabled",
        value: true,
        updatedAt: Date.now(),
      });
    });
    await bid(t, ALICE, lotId, START, 10_700);

    const result = await bid(t, BOB, lotId, 10_500, 10_900);

    expect(await leader(t, lotId)).toEqual({ price: 10_900, winner: BOB });
    expect(await history(t, lotId)).toEqual([
      [ALICE, START],
      [BOB, 10_500],
      [BOB, 10_900],
    ]);
    expect(result).toMatchObject({
      proxyBidActive: false,
      nextBidAmount: null,
      confirmedMaxBid: 10_900,
    });
    expect(await notices(t, ALICE, "outbid")).toHaveLength(1);
  });

  it("lets a leader raise their own maximum without bidding against themselves", async () => {
    const t = makeContext();
    const { lotId } = await world(t, setup);
    await tieAtTenThousand(t, lotId);

    await bid(t, ALICE, lotId, 10_500, 12_000);
    expect(await leader(t, lotId)).toEqual({ price: 10_500, winner: ALICE });
    expect(await history(t, lotId)).toHaveLength(4);

    await bid(t, BOB, lotId, 11_900);
    expect(await leader(t, lotId)).toEqual({ price: 12_000, winner: ALICE });
  });

  // ADR 0026: raising a maximum keeps the row's place in the tie order.
  it("keeps a raised maximum in its first place among equal maximums", async () => {
    const t = makeContext();
    const { lotId } = await world(t, setup);
    await bid(t, BOB, lotId, START, START);
    await bid(t, ALICE, lotId, 9500, 12_000);

    await bid(t, BOB, lotId, 12_000, 12_000);

    expect(await leader(t, lotId)).toEqual({ price: 12_000, winner: BOB });
  });

  it("extends a closing lot for the bid and keeps the earlier bidder ahead", async () => {
    const t = makeContext();
    const { auctionId, lotId } = await world(
      t,
      setup,
      {},
      { endTime: DAY_TIME + 30_000 }
    );
    await bid(t, ALICE, lotId, START, 10_000);
    vi.setSystemTime(Date.now() + MINUTE);

    await bid(t, BOB, lotId, 10_000);

    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(lot?.extendedEndTime).toBe(Date.now() + 2 * MINUTE);
    expect(await leader(t, lotId)).toEqual({ price: 10_000, winner: ALICE });

    vi.setSystemTime(Date.now() + 3 * MINUTE);
    await t.mutation(internal.auctions.internal.settleExpiredLots, {});
    const settled = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(settled).toMatchObject({
      status: "sold",
      winnerId: ALICE,
      auctionId,
    });
  });
});

describe("more bidders share one maximum than are read at once (#580)", () => {
  it.each([
    ["a stamped lot", DAY_TIME - HOUR, false],
    ["a lot from before sale tagging", undefined, false],
    ["a lot whose top maximum may no longer bid", DAY_TIME - HOUR, true],
  ])(
    "gives %s to the earliest of them",
    async (_name, saleAssignedAt, blocked) => {
      const t = makeContext();
      const { lotId } = await world(t, SETUPS[0], { saleAssignedAt });
      if (blocked) {
        // No profile, so this higher maximum is dropped when it is ranked.
        await t.run(async (ctx) => {
          await ctx.db.insert("proxy_bids", {
            lotId,
            bidderId: "user_blocked",
            maxBid: 15_000,
            updatedAt: Date.now(),
            saleAssignedAt,
          });
        });
      }
      const sharers = [
        ALICE,
        ...Array.from({ length: 11 }, (_, i) => `user_sharer_${String(i)}`),
      ];
      for (const bidderId of sharers) {
        vi.setSystemTime(Date.now() + 1000);
        await t.run(async (ctx) => {
          const now = Date.now();
          if (bidderId !== ALICE) {
            await ctx.db.insert("profiles", {
              userId: bidderId,
              name: bidderId,
              role: "buyer",
              isVerified: true,
              createdAt: now,
              updatedAt: now,
            });
          }
          await ctx.db.insert("proxy_bids", {
            lotId,
            bidderId,
            maxBid: 12_000,
            updatedAt: now,
            saleAssignedAt,
          });
        });
      }

      await bid(t, BOB, lotId, START);

      expect(await leader(t, lotId)).toEqual({ price: 12_000, winner: ALICE });
    }
  );
});

describe("the earlier bidder of a tie is the leader", () => {
  it("in the lot page's state and history", async () => {
    const t = makeContext();
    const { lotId } = await world(t);
    await tieAtTenThousand(t, lotId);

    expect(
      await as(t, ALICE).query(api.auctions.getMyLotBidState, { lotId })
    ).toMatchObject({ state: "leading", myHighest: 10_000 });
    expect(
      await as(t, BOB).query(api.auctions.getMyLotBidState, { lotId })
    ).toMatchObject({ state: "outbid", myHighest: 10_000 });

    const shown = await as(t, ALICE).query(api.auctions.getLotBidHistory, {
      lotId,
    });
    expect(shown.bids.map((row) => [row.isMine, row.amount])).toEqual([
      [true, 10_000],
      [false, 10_000],
      [true, START],
    ]);

    const admin = await as(t, ADMIN).query(api.auctions.getLotBids, {
      lotId,
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(admin.page.map((row) => row.bidderId)).toEqual([ALICE, BOB, ALICE]);
  });

  it("in My bids", async () => {
    const t = makeContext();
    const { lotId } = await world(t);
    await tieAtTenThousand(t, lotId);

    const mine = await as(t, ALICE).query(api.auctions.getMyBidsOverview);
    const theirs = await as(t, BOB).query(api.auctions.getMyBidsOverview);

    expect(mine.bidding[0].isWinning).toBe(true);
    expect(theirs.bidding[0].isWinning).toBe(false);
  });

  it.each([
    ["when a held outbid push is checked", false],
    ["when that lot was relisted and Bob bid more in its earlier sale", true],
  ])("%s", async (_name, relisted) => {
    const t = makeContext();
    const { lotId } = await world(
      t,
      SETUPS[0],
      relisted ? { saleAssignedAt: DAY_TIME - HOUR } : {}
    );
    await tieAtTenThousand(t, lotId);
    if (relisted) {
      await t.run(async (ctx) => {
        await ctx.db.insert("bids", {
          lotId,
          bidderId: BOB,
          amount: 50_000,
          timestamp: DAY_TIME - 48 * HOUR,
          status: "valid",
          saleAssignedAt: DAY_TIME - 72 * HOUR,
        });
      });
    }
    // Both have an outbid push held. Only Bob's is still true.
    await t.run(async (ctx) => {
      for (const userId of [ALICE, BOB]) {
        await ctx.db.insert("pushSubscriptions", {
          userId,
          endpoint: `https://push.example/${userId}`,
          p256dh: "p256dh-key",
          auth: "auth-key",
          createdAt: Date.now(),
        });
        await ctx.db.insert("pushThrottle", {
          userId,
          lotId,
          lastSentAt: Date.now(),
          pending: {
            kind: "outbid",
            title: userId,
            body: "Outbid",
            url: "/",
            tag: `outbid-${lotId}`,
          },
        });
      }
    });
    vi.setSystemTime(Date.now() + 31 * MINUTE);

    for (const userId of [ALICE, BOB]) {
      await t.mutation(internal.push.flushThrottledPush, { userId, lotId });
    }

    const jobs = await t.run(async (ctx) =>
      ctx.db.system.query("_scheduled_functions").collect()
    );
    const sent = JSON.stringify(
      jobs
        .filter((job) => job.name.includes("sendPushBatch"))
        .map((job) => job.args)
    );
    expect(sent).toContain(BOB);
    expect(sent).not.toContain(ALICE);
  });
});

// A lot with an assignment stamp is ranked through the amount index; one from
// before stamping is ranked by reading its bids. Both must agree.
describe.each([
  { name: "a stamped lot", saleAssignedAt: DAY_TIME - HOUR },
  { name: "an unstamped lot", saleAssignedAt: undefined },
])("settling a tie on $name", ({ saleAssignedAt }) => {
  const close = async (t: Ctx, lotId: Id<"lots">) =>
    await as(t, ADMIN).mutation(api.auctions.mutations.publish.closeLotEarly, {
      lotId,
    });

  it("sells to the earlier bidder when the sale ends", async () => {
    const t = makeContext();
    const { lotId } = await world(t, SETUPS[0], { saleAssignedAt });
    await tieAtTenThousand(t, lotId);
    vi.setSystemTime(Date.now() + 2 * HOUR);

    await t.mutation(internal.auctions.internal.settleExpiredLots, {});

    expect(await leader(t, lotId)).toEqual({ price: 10_000, winner: ALICE });
    const payments = await t.run(async (ctx) =>
      ctx.db.query("lotPayments").collect()
    );
    expect(payments.map((row) => row.buyerId)).toEqual([ALICE]);
    expect(await notices(t, ALICE, "lotWon")).toHaveLength(1);
    expect(await notices(t, BOB, "lotWon")).toEqual([]);
  });

  it("sells to the earlier bidder on an early close", async () => {
    const t = makeContext();
    const { lotId } = await world(t, SETUPS[0], { saleAssignedAt });
    await tieAtTenThousand(t, lotId);

    expect(await close(t, lotId)).toMatchObject({
      finalStatus: "sold",
      winnerId: ALICE,
      winningAmount: 10_000,
    });
  });

  it("puts the earlier bidder before the seller below reserve", async () => {
    const t = makeContext();
    const { lotId } = await world(t, SETUPS[0], {
      saleAssignedAt,
      reservePrice: 20_000,
    });
    await tieAtTenThousand(t, lotId);

    await close(t, lotId);

    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    expect(lot).toMatchObject({
      status: "under_consideration",
      winnerId: ALICE,
    });
  });

  it.each([
    { voided: 0, winner: ALICE, label: "the opening bid" },
    { voided: 1, winner: ALICE, label: "the tied later bid" },
    { voided: 2, winner: BOB, label: "the automatic reply" },
  ])("recalculates after $label is voided", async ({ voided, winner }) => {
    const t = makeContext();
    const { lotId } = await world(t, SETUPS[0], { saleAssignedAt });
    await tieAtTenThousand(t, lotId);
    const rows = await bidRows(t, lotId);

    await as(t, ADMIN).mutation(api.admin.mutations.voidBid, {
      bidId: rows[voided]._id,
      reason: "test",
    });

    expect(await leader(t, lotId)).toEqual({ price: 10_000, winner });
  });

  it("keeps the earlier bidder when winners are re-synced", async () => {
    const t = makeContext();
    const { lotId } = await world(t, SETUPS[0], { saleAssignedAt });
    await tieAtTenThousand(t, lotId);

    await as(t, ADMIN).mutation(api.admin.mutations.syncLotWinners, {});

    expect(await leader(t, lotId)).toEqual({ price: 10_000, winner: ALICE });
  });
});
