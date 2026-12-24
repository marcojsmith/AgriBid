/// <reference types="vite/client" />

/**
 * Stored bidder numbers: what the bid transaction writes, that the public
 * history reads them without changing any "Bidder N" label, that lots from
 * before them keep the old read, and that rows go when bids go.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import { getLotBidHistoryHandler } from "./auctions/queries/lotPage";
import { handleNewBid } from "./auctions/proxy_bidding";
import { clearBidderNumbers, insertBid } from "./lib/bidderNumbers";
import { docsRead } from "./lib/readCounter.testHelpers";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.*s");

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

const ALICE = "alice-1";
const BOB = "bob-1";
const CAROL = "carol-1";
const DAVE = "dave-1";

/**
 * Inserts a public lot.
 *
 * @param t - Test context
 * @returns The lot id
 */
async function insertLot(t: TestContext): Promise<Id<"lots">> {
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
      currentPrice: 100,
      minIncrement: 10,
      sellerId: "seller-1",
      status: "assigned",
      images: [],
    })
  );
}

/**
 * Places bids in order, one transaction each.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @param bidders - Bidder of each bid, oldest first
 * @param stored - False to insert as code from before stored numbers did
 */
async function bid(
  t: TestContext,
  lotId: Id<"lots">,
  bidders: string[],
  stored = true
): Promise<void> {
  for (const bidderId of bidders) {
    await t.run(async (ctx) => {
      const existing = await ctx.db
        .query("bids")
        .withIndex("by_lot", (q) => q.eq("lotId", lotId))
        .collect();
      const row = {
        lotId,
        bidderId,
        amount: 110 + existing.length * 10,
        timestamp: 1_000 + existing.length,
        status: "valid" as const,
      };
      if (stored) await insertBid(ctx, row);
      else await ctx.db.insert("bids", row);
    });
  }
}

/**
 * The stored numbers of a lot, by number.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @returns `[bidderId, number]` pairs
 */
async function stored(
  t: TestContext,
  lotId: Id<"lots">
): Promise<[string, number][]> {
  const rows = await t.run((ctx) =>
    ctx.db
      .query("lotBidders")
      .withIndex("by_lotId_and_number", (q) => q.eq("lotId", lotId))
      .collect()
  );
  return rows.map((row) => [row.bidderId, row.number]);
}

/**
 * The labels the public history shows, newest first.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @returns The labels
 */
async function labels(t: TestContext, lotId: Id<"lots">): Promise<string[]> {
  const result = await t.query(api.auctions.getLotBidHistory, { lotId });
  return result.bids.map((row) => row.label);
}

describe("stored bidder numbers", () => {
  it("numbers each bidder once, in first-bid order, per lot", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    const other = await insertLot(t);
    await bid(t, lotId, [BOB, ALICE, BOB, CAROL, ALICE]);
    await bid(t, other, [CAROL]);

    expect(await stored(t, lotId)).toEqual([
      [BOB, 1],
      [ALICE, 2],
      [CAROL, 3],
    ]);
    expect(await stored(t, other)).toEqual([[CAROL, 1]]);
  });

  it("keeps the number of a bidder whose bid was voided", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await bid(t, lotId, [BOB]);
    await t.run(async (ctx) => {
      const [first] = await ctx.db.query("bids").collect();
      await ctx.db.patch("bids", first._id, { status: "voided" });
    });
    await bid(t, lotId, [ALICE]);

    expect(await labels(t, lotId)).toEqual(["Bidder 2"]);
  });

  it("numbers manual and automatic bids of the real bid path", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await t.run(async (ctx) => {
      for (const userId of [ALICE, BOB]) {
        await ctx.db.insert("profiles", {
          userId,
          role: "buyer",
          isVerified: true,
          kycStatus: "verified",
          createdAt: 1,
          updatedAt: 1,
        });
        await ctx.db.insert("registrationDeposits", {
          userId,
          reference: userId,
          status: "received",
          amount: 5000,
          receivedAt: 1,
          createdAt: 1,
          updatedAt: 1,
        });
      }
    });

    await t.run((ctx) => handleNewBid(ctx, lotId, ALICE, 110, 500));
    // Bob's bid is answered at once by Alice's standing proxy.
    await t.run((ctx) => handleNewBid(ctx, lotId, BOB, 130));

    expect(await stored(t, lotId)).toEqual([
      [ALICE, 1],
      [BOB, 2],
    ]);
    expect(await labels(t, lotId)).toEqual([
      "Bidder 1",
      "Bidder 2",
      "Bidder 1",
    ]);
  });

  it("gives two bids sent together different numbers", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await Promise.all(
      [ALICE, BOB].map((bidderId) =>
        t.run((ctx) =>
          insertBid(ctx, {
            lotId,
            bidderId,
            amount: 110,
            timestamp: 1_000,
            status: "valid",
          })
        )
      )
    );

    expect((await stored(t, lotId)).map(([, number]) => number)).toEqual([
      1, 2,
    ]);
  });

  it("shows the stored numbers without reading the lot's older bids", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await bid(t, lotId, [ALICE, ...Array<string>(30).fill(BOB)]);

    const read = await docsRead(t, (ctx) =>
      getLotBidHistoryHandler(ctx, { lotId, preview: true })
    );

    // The lot, the 4 newest bids and Bob's number (no counter row here).
    expect(read).toBe(1 + 4 + 1);
    expect(await labels(t, lotId)).toContain("Bidder 2");
  });

  it("numbers a bidder who joins after the lot's 500th bid", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++) {
        await insertBid(ctx, {
          lotId,
          bidderId: i < 500 ? ALICE : BOB,
          amount: 110 + i,
          timestamp: 1_000 + i,
          status: "valid",
        });
      }
    });

    expect((await labels(t, lotId))[0]).toBe("Bidder 2");
  });
});

describe("lots with bids from before stored numbers", () => {
  it("stores nothing for them and keeps their labels", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await bid(t, lotId, [ALICE, BOB], false);
    await bid(t, lotId, [CAROL, ALICE, DAVE]);

    expect(await stored(t, lotId)).toEqual([]);
    expect(await labels(t, lotId)).toEqual([
      "Bidder 4",
      "Bidder 1",
      "Bidder 3",
      "Bidder 2",
      "Bidder 1",
    ]);
  });

  it("reads the old way when a shown bidder has no stored number", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    await bid(t, lotId, [ALICE]);
    // A bid written by older code during a rollback.
    await bid(t, lotId, [BOB], false);

    expect(await labels(t, lotId)).toEqual(["Bidder 2", "Bidder 1"]);
  });
});

describe("clearBidderNumbers", () => {
  it("removes one lot's rows, and the lot then reads the old way", async () => {
    const t = createTestContext();
    const lotId = await insertLot(t);
    const other = await insertLot(t);
    await bid(t, lotId, [ALICE, BOB]);
    await bid(t, other, [ALICE]);

    await t.run((ctx) => clearBidderNumbers(ctx, lotId));

    expect(await stored(t, lotId)).toEqual([]);
    expect(await stored(t, other)).toEqual([[ALICE, 1]]);
    await bid(t, lotId, [CAROL]);
    expect(await stored(t, lotId)).toEqual([]);
    expect(await labels(t, lotId)).toEqual([
      "Bidder 3",
      "Bidder 2",
      "Bidder 1",
    ]);
  });
});
