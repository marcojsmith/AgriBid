/// <reference types="vite/client" />

/**
 * Integration coverage for the lot page queries: the masked bid history, the
 * caller's leading/outbid state and the lot detail's privacy rules.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import {
  getLotBidHistoryHandler,
  LOT_BID_HISTORY_LIMIT,
} from "./auctions/queries/lotPage";
import { LOT_BID_PREVIEW_LIMIT } from "./constants";
import { insertBid } from "./lib/bidderNumbers";
import { bidCounterName } from "./lib/lotCounters";
import { docsRead } from "./lib/readCounter.testHelpers";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.*s");

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

const SELLER = "seller-1";
const ALICE = "alice-1";
const BOB = "bob-1";

/**
 * Inserts a lot with a reserve of 300.
 *
 * @param t - Test context
 * @param overrides - Fields to override
 * @param overrides.status - Lot status
 * @param overrides.winnerId - The winner
 * @returns The lot id
 */
async function insertLot(
  t: TestContext,
  overrides: { status?: "assigned" | "draft"; winnerId?: string } = {}
): Promise<Id<"lots">> {
  return await t.run((ctx) =>
    ctx.db.insert("lots", {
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
      sellerId: SELLER,
      status: overrides.status ?? "assigned",
      winnerId: overrides.winnerId,
      images: [],
    })
  );
}

/**
 * Inserts bids in time order and the matching valid-bid counter.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @param bids - Bidder, amount and optional voided flag, oldest first
 * @param numbered - Store bidder numbers as the bid path does; false leaves the
 *   lot as bids from before them did
 */
async function insertBids(
  t: TestContext,
  lotId: Id<"lots">,
  bids: { bidderId: string; amount: number; voided?: boolean }[],
  numbered = false
): Promise<void> {
  await t.run(async (ctx) => {
    let timestamp = 1_000;
    for (const bid of bids) {
      const row = {
        lotId,
        bidderId: bid.bidderId,
        amount: bid.amount,
        timestamp: (timestamp += 1000),
        status: bid.voided ? ("voided" as const) : ("valid" as const),
      };
      if (numbered) await insertBid(ctx, row);
      else await ctx.db.insert("bids", row);
    }
    await ctx.db.insert("counters", {
      name: bidCounterName(lotId),
      total: bids.filter((bid) => !bid.voided).length,
      updatedAt: Date.now(),
    });
  });
}

describe("getLotBidHistory", () => {
  it("masks other bidders, shows 'You', skips voided bids and counts valid ones", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await insertBids(t, lotId, [
      { bidderId: ALICE, amount: 110 },
      { bidderId: BOB, amount: 120, voided: true },
      { bidderId: BOB, amount: 130 },
    ]);

    const asAlice = await t
      .withIdentity({ subject: ALICE })
      .query(api.auctions.getLotBidHistory, { lotId });

    expect(asAlice.total).toBe(2);
    expect(asAlice.bids.map((bid) => bid.amount)).toEqual([130, 110]);
    expect(asAlice.bids.map((bid) => bid.isMine)).toEqual([false, true]);
    expect(asAlice.bids[1]?.label).toBe("You");
    expect(asAlice.bids[0]?.label).toBe("Bidder 2");
    expect(JSON.stringify(asAlice)).not.toContain(BOB);
    expect(JSON.stringify(asAlice)).not.toContain(ALICE);
  });

  it("never shows 'You' to a signed-out visitor", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await insertBids(t, lotId, [{ bidderId: ALICE, amount: 110 }]);

    const result = await t.query(api.auctions.getLotBidHistory, { lotId });

    expect(result.bids[0]?.isMine).toBe(false);
    expect(result.bids[0]?.label).not.toBe("You");
  });

  it("returns at most the newest 20 bids but the full count", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await insertBids(
      t,
      lotId,
      Array.from({ length: LOT_BID_HISTORY_LIMIT + 5 }, (_, i) => ({
        bidderId: BOB,
        amount: 100 + i,
      }))
    );

    const result = await t.query(api.auctions.getLotBidHistory, { lotId });

    expect(result.bids).toHaveLength(LOT_BID_HISTORY_LIMIT);
    expect(result.total).toBe(LOT_BID_HISTORY_LIMIT + 5);
    expect(result.bids[0]?.amount).toBe(100 + LOT_BID_HISTORY_LIMIT + 4);
  });

  it("returns nothing for a lot that is not public", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t, { status: "draft" });
    await insertBids(t, lotId, [{ bidderId: ALICE, amount: 110 }]);

    for (const preview of [false, true]) {
      expect(
        await t.query(api.auctions.getLotBidHistory, { lotId, preview })
      ).toEqual({ bids: [], total: 0, hasMore: false });
    }
  });
});

describe("getLotBidHistory preview", () => {
  const BIDDERS = [ALICE, BOB, "carol-1", "dave-1", "erin-1"];

  /**
   * A history with several bidders; `voided` marks bids by position.
   *
   * @param count - Number of bids
   * @param voided - Whether the bid at a position was voided
   * @returns The bids, oldest first
   */
  function history(
    count: number,
    voided: (i: number) => boolean = () => false
  ) {
    return Array.from({ length: count }, (_, i) => ({
      // Later bidders join later, so the newest bids are not all "Bidder 1".
      bidderId: BIDDERS[(i * 3) % Math.min(BIDDERS.length, 1 + (i >> 1))],
      amount: 100 + i * 10,
      voided: voided(i),
    }));
  }

  /**
   * What the lot page was sent before the short list: the newest 20 of the
   * newest 40 bids that are not voided, numbered in first-bid order.
   *
   * @param t - Test context
   * @param lotId - The lot
   * @param viewer - The signed-in user, if any
   * @returns The rows
   */
  async function todayRows(
    t: TestContext,
    lotId: Id<"lots">,
    viewer: string | null
  ) {
    const all = await t.run((ctx) =>
      ctx.db
        .query("bids")
        .withIndex("by_lot", (q) => q.eq("lotId", lotId))
        .collect()
    );
    const order = [...new Set(all.map((bid) => bid.bidderId))];
    return all
      .reverse()
      .slice(0, 40)
      .filter((bid) => bid.status !== "voided")
      .slice(0, 20)
      .map((bid) => ({
        _id: bid._id,
        amount: bid.amount,
        timestamp: bid.timestamp,
        label:
          bid.bidderId === viewer
            ? "You"
            : `Bidder ${String(order.indexOf(bid.bidderId) + 1)}`,
        isMine: bid.bidderId === viewer,
      }));
  }

  const cases: [string, ReturnType<typeof history>][] = [
    ["no bids", []],
    ["one bid", history(1)],
    ["exactly three", history(3)],
    ["four", history(4)],
    ["more than twenty", history(30)],
    ["voided among the newest", history(12, (i) => i > 6 && i % 2 === 0)],
    ["three left after voiding", history(6, (i) => i % 2 === 1)],
    ["mostly voided newest forty", history(60, (i) => i >= 22)],
    ["all newest forty voided", history(45, (i) => i >= 3)],
  ];

  describe.each([
    ["stored numbers", true],
    ["a lot without stored numbers", false],
  ])("with %s", (_how, numbered) => {
    it.each(cases)(
      "shows the same rows, labels and button as before: %s",
      async (_name, bids) => {
        const t = createTestContext();
        const lotId = await insertLot(t);
        await insertBids(t, lotId, bids, numbered);

        for (const viewer of [null, ALICE]) {
          const caller = viewer ? t.withIdentity({ subject: viewer }) : t;
          const today = await todayRows(t, lotId, viewer);
          const total = bids.filter((bid) => !bid.voided).length;

          const full = await caller.query(api.auctions.getLotBidHistory, {
            lotId,
          });
          const short = await caller.query(api.auctions.getLotBidHistory, {
            lotId,
            preview: true,
          });

          expect(full.bids).toEqual(today);
          expect(full.total).toBe(total);
          expect(short).toEqual({
            bids: today.slice(0, LOT_BID_PREVIEW_LIMIT),
            total,
            // "Show all" appeared when the page held more rows than it listed.
            hasMore: today.length > LOT_BID_PREVIEW_LIMIT,
          });
        }
      }
    );
  });

  it("answers with the new bid once one is placed", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await insertBids(t, lotId, history(3));
    const read = () =>
      t.query(api.auctions.getLotBidHistory, { lotId, preview: true });
    expect((await read()).hasMore).toBe(false);

    await t.run((ctx) =>
      ctx.db.insert("bids", {
        lotId,
        bidderId: "frank-1",
        amount: 900,
        timestamp: 90_000,
        status: "valid",
      })
    );

    const after = await read();
    expect(after.bids.map((bid) => bid.amount)).toEqual([900, 120, 110]);
    expect(after.hasMore).toBe(true);
  });

  it("reads only the rows it shows from the newest bids", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await insertBids(t, lotId, history(30));
    // Without stored numbers, as a lot from before them.
    const count = (preview: boolean) =>
      docsRead(t, (ctx) => getLotBidHistoryHandler(ctx, { lotId, preview }));

    // Lot and bid counter, 30 bids to number the bidders, then the newest
    // rows: one more than the short list, or one more than the full list.
    expect(await count(true)).toBe(2 + 30 + LOT_BID_PREVIEW_LIMIT + 1);
    expect(await count(false)).toBe(2 + 30 + LOT_BID_HISTORY_LIMIT + 1);
  });
});

describe("getLotById listedBidCount", () => {
  it.each([
    ["an imported sold lot with its one bid", "wbt:1", "sold", 1, 1],
    ["an imported unsold lot with no bid row", "wbt:1", "unsold", 0, 0],
    ["a long history", "wbt:1", "sold", 8, LOT_BID_PREVIEW_LIMIT + 1],
    ["a live imported lot", "wbt:1", "assigned", 2, undefined],
    ["a lot sold here", undefined, "sold", 8, undefined],
  ] as const)(
    "is right for %s",
    async (_name, seedId, status, rows, listed) => {
      const t = createTestContext();
      const lotId = await insertLot(t);
      await t.run((ctx) => ctx.db.patch("lots", lotId, { seedId, status }));
      await insertBids(
        t,
        lotId,
        Array.from({ length: rows }, (_, i) => ({
          bidderId: BOB,
          amount: 110 + i,
        }))
      );

      const lot = await t.query(api.auctions.getLotById, { lotId });

      expect(lot?.listedBidCount).toBe(listed);
    }
  );

  it("leaves voided bids out", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { seedId: "wbt:1", status: "sold" })
    );
    await insertBids(t, lotId, [
      { bidderId: ALICE, amount: 110 },
      { bidderId: BOB, amount: 120, voided: true },
    ]);

    const lot = await t.query(api.auctions.getLotById, { lotId });

    expect(lot?.listedBidCount).toBe(1);
  });

  it("stops looking where the history does", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { seedId: "wbt:1", status: "sold" })
    );
    // One valid bid behind more voided ones than either of them looks through.
    await insertBids(t, lotId, [
      { bidderId: ALICE, amount: 110 },
      ...Array.from({ length: LOT_BID_HISTORY_LIMIT * 2 }, (_, i) => ({
        bidderId: BOB,
        amount: 120 + i,
        voided: true,
      })),
    ]);

    const lot = await t.query(api.auctions.getLotById, { lotId });
    const history = await t.query(api.auctions.getLotBidHistory, {
      lotId,
      preview: true,
    });

    expect(history.bids).toHaveLength(0);
    expect(lot?.listedBidCount).toBe(0);
  });
});

describe("getMyLotBidState", () => {
  it("is none for a signed-out visitor and for a user who has not bid", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await insertBids(t, lotId, [{ bidderId: BOB, amount: 110 }]);

    const expected = { state: "none", myHighest: null };
    expect(await t.query(api.auctions.getMyLotBidState, { lotId })).toEqual(
      expected
    );
    expect(
      await t
        .withIdentity({ subject: ALICE })
        .query(api.auctions.getMyLotBidState, { lotId })
    ).toEqual(expected);
  });

  it("is leading on the top bid and outbid once someone bids higher", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await insertBids(t, lotId, [
      { bidderId: BOB, amount: 110 },
      { bidderId: ALICE, amount: 120 },
    ]);
    const alice = t.withIdentity({ subject: ALICE });

    expect(await alice.query(api.auctions.getMyLotBidState, { lotId })).toEqual(
      { state: "leading", myHighest: 120 }
    );

    await insertBids(t, lotId, [{ bidderId: BOB, amount: 130 }]);
    expect(await alice.query(api.auctions.getMyLotBidState, { lotId })).toEqual(
      { state: "outbid", myHighest: 120 }
    );
  });

  it("ignores voided bids when finding the leader", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await insertBids(t, lotId, [
      { bidderId: ALICE, amount: 120 },
      { bidderId: BOB, amount: 500, voided: true },
    ]);

    const result = await t
      .withIdentity({ subject: ALICE })
      .query(api.auctions.getMyLotBidState, { lotId });

    expect(result).toEqual({ state: "leading", myHighest: 120 });
  });

  it("counts only the lot's current sale after a relist", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { saleAssignedAt: 2_000 });
      await ctx.db.insert("bids", {
        lotId,
        bidderId: BOB,
        amount: 900,
        timestamp: 1_000,
        status: "valid",
        saleAssignedAt: 1_000,
      });
      await ctx.db.insert("bids", {
        lotId,
        bidderId: ALICE,
        amount: 150,
        timestamp: 3_000,
        status: "valid",
        saleAssignedAt: 2_000,
      });
      await ctx.db.insert("bids", {
        lotId,
        bidderId: "carol-1",
        amount: 700,
        timestamp: 1_500,
        status: "valid",
        saleAssignedAt: 1_000,
      });
    });

    expect(
      await t
        .withIdentity({ subject: ALICE })
        .query(api.auctions.getMyLotBidState, { lotId })
    ).toEqual({ state: "leading", myHighest: 150 });
    // Carol only bid in the earlier sale, so she has no position now.
    expect(
      await t
        .withIdentity({ subject: "carol-1" })
        .query(api.auctions.getMyLotBidState, { lotId })
    ).toEqual({ state: "none", myHighest: null });
  });

  it("is none when the user's only bids were voided", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await insertBids(t, lotId, [
      { bidderId: ALICE, amount: 120, voided: true },
    ]);

    const result = await t
      .withIdentity({ subject: ALICE })
      .query(api.auctions.getMyLotBidState, { lotId });

    expect(result.state).toBe("none");
  });
});

describe("getLotById privacy", () => {
  it("hides the reserve, seller id and winner id from a buyer", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t, { winnerId: BOB });
    await insertBids(t, lotId, [{ bidderId: BOB, amount: 200 }]);

    const detail = await t
      .withIdentity({ subject: ALICE })
      .query(api.auctions.getLotById, { lotId });

    expect(detail).not.toBeNull();
    expect(detail).not.toHaveProperty("reservePrice");
    expect(detail).not.toHaveProperty("sellerId");
    expect(detail).not.toHaveProperty("winnerId");
    expect(detail).toMatchObject({
      reserveState: "not_met",
      bidCount: 1,
      isSeller: false,
      isWinner: false,
    });
  });

  it("gives the seller their reserve and the winner their flag", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t, { winnerId: BOB });

    const asSeller = await t
      .withIdentity({ subject: SELLER })
      .query(api.auctions.getLotById, { lotId });
    const asWinner = await t
      .withIdentity({ subject: BOB })
      .query(api.auctions.getLotById, { lotId });

    expect(asSeller).toMatchObject({ reservePrice: 300, isSeller: true });
    expect(asWinner).toMatchObject({ isWinner: true });
    expect(asWinner).not.toHaveProperty("reservePrice");
  });

  it("resolves the buyer premium as a fraction", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, {
        resolvedBuyerPremiumPct: 0.1,
        premiumSource: "auction",
      })
    );

    const detail = await t.query(api.auctions.getLotById, { lotId });

    expect(detail?.buyerPremiumFraction).toBe(0.1);
  });
});

describe("getLotNeighbours", () => {
  /**
   * Inserts numbered lots into one sale.
   *
   * @param t - Test context
   * @param specs - Lot number, status and hidden flag per lot
   * @returns The lot ids in the same order
   */
  async function insertSale(
    t: TestContext,
    specs: { n: number; status?: "assigned" | "draft"; hidden?: boolean }[]
  ): Promise<Id<"lots">[]> {
    return await t.run(async (ctx) => {
      const auctionId = await ctx.db.insert("auctions", {
        title: "Sale",
        startTime: 1,
        endTime: 2,
        status: "published",
        createdBy: "admin",
        createdAt: 1,
        updatedAt: 1,
      });
      const ids: Id<"lots">[] = [];
      for (const spec of specs) {
        ids.push(
          await ctx.db.insert("lots", {
            title: "Lot",
            make: "m",
            model: "m",
            year: 2020,
            operatingHours: 1,
            location: "x",
            reservePrice: 1,
            startingPrice: 1,
            currentPrice: 1,
            minIncrement: 1,
            sellerId: SELLER,
            status: spec.status ?? "assigned",
            auctionId,
            lotNumber: spec.n,
            hiddenByFlags: spec.hidden,
            images: [],
          })
        );
      }
      return ids;
    });
  }

  it("returns the previous and next lot, skipping hidden and non-public ones", async () => {
    const t = createTestContext();
    const [a, , , d, e] = await insertSale(t, [
      { n: 1 },
      { n: 2, hidden: true },
      { n: 3, status: "draft" },
      { n: 4 },
      { n: 5 },
    ]);

    const middle = await t.query(api.auctions.getLotNeighbours, {
      lotId: d,
    });
    expect(middle.prev?._id).toBe(a);
    expect(middle.prev?.lotNumber).toBe(1);
    expect(middle.next?._id).toBe(e);
  });

  it("is null at the ends of the sale and for lots without a number", async () => {
    const t = createTestContext();
    const [first, last] = await insertSale(t, [{ n: 1 }, { n: 2 }]);
    expect(
      await t.query(api.auctions.getLotNeighbours, {
        lotId: first,
      })
    ).toMatchObject({ prev: null, next: { lotNumber: 2 } });
    expect(
      await t.query(api.auctions.getLotNeighbours, {
        lotId: last,
      })
    ).toMatchObject({ prev: { lotNumber: 1 }, next: null });

    const loose = await insertLot(t);
    expect(
      await t.query(api.auctions.getLotNeighbours, { lotId: loose })
    ).toEqual({ prev: null, next: null });
  });
});

describe("getLotHeadline", () => {
  /**
   * Inserts a sale in the given status.
   *
   * @param t - Test context
   * @param status - Sale status
   * @returns The sale id
   */
  async function insertSale(
    t: TestContext,
    status: "draft" | "published"
  ): Promise<Id<"auctions">> {
    return await t.run((ctx) =>
      ctx.db.insert("auctions", {
        title: "Sale",
        status,
        startTime: 1,
        endTime: 9_999_999_999_999,
        createdBy: SELLER,
        createdAt: 1,
        updatedAt: 1,
      })
    );
  }

  it("returns the number, title and close time of a public lot", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    const auctionId = await insertSale(t, "published");
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { auctionId, lotNumber: 3 })
    );
    expect(await t.query(api.auctions.getLotHeadline, { lotId })).toEqual({
      lotNumber: 3,
      title: "Lot",
      closesAt: 9_999_999_999_999,
      open: true,
      started: true,
    });
  });

  it("prefers an anti-snipe extended end time", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    const auctionId = await insertSale(t, "published");
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { auctionId, extendedEndTime: 5_000 })
    );
    const result = await t.query(api.auctions.getLotHeadline, { lotId });
    expect(result?.closesAt).toBe(5_000);
    // That time has passed, so there is nothing left to bid on.
    expect(result?.open).toBe(false);
  });

  it("hides a lot in a draft sale", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    const auctionId = await insertSale(t, "draft");
    await t.run((ctx) => ctx.db.patch("lots", lotId, { auctionId }));
    expect(await t.query(api.auctions.getLotHeadline, { lotId })).toBeNull();
  });

  it("hides a lot hidden by flags", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    const auctionId = await insertSale(t, "published");
    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, { auctionId, hiddenByFlags: true })
    );
    expect(await t.query(api.auctions.getLotHeadline, { lotId })).toBeNull();
  });

  it("hides draft lots and lots outside a sale", async () => {
    const t = createTestContext();
    const draft = await insertLot(t, { status: "draft" });
    const auctionId = await insertSale(t, "published");
    await t.run((ctx) => ctx.db.patch("lots", draft, { auctionId }));
    expect(
      await t.query(api.auctions.getLotHeadline, { lotId: draft })
    ).toBeNull();

    const loose = await insertLot(t);
    expect(
      await t.query(api.auctions.getLotHeadline, { lotId: loose })
    ).toBeNull();
  });

  it("returns null for a string that is not a lot id", async () => {
    const t = createTestContext();
    expect(
      await t.query(api.auctions.getLotHeadline, { lotId: "not-an-id" })
    ).toBeNull();
    // A real id from another table is not a lot either.
    const saleId = await insertSale(t, "published");
    expect(
      await t.query(api.auctions.getLotHeadline, { lotId: saleId })
    ).toBeNull();
  });
});
