/// <reference types="vite/client" />

/**
 * Per-sale bid increment tables against an in-memory Convex backend: manual and
 * proxy bids, the next-bid values queries send, the admin setter and the freeze
 * once bidding opens.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { IncrementBand } from "./lib/increment";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const SELLER = "user_seller";
const ALICE = "user_alice";
const BOB = "user_bob";
const CAROL = "user_carol";
const HOUR = 60 * 60 * 1000;

const TABLE: IncrementBand[] = [
  { from: 0, increment: 100 },
  { from: 1000, increment: 250 },
  { from: 5000, increment: 1000 },
];

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 9, 8, 0));
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * Seeds an admin, a seller and three verified buyers, with deposits off.
 *
 * @param t - Test context
 */
async function seedPeople(t: Ctx): Promise<void> {
  await t.run(async (ctx) => {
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
  });
}

/**
 * Inserts an open, published sale.
 *
 * @param t - Test context
 * @param overrides - Field overrides
 * @returns The sale id
 */
async function insertSale(
  t: Ctx,
  overrides: Partial<Doc<"auctions">> = {}
): Promise<Id<"auctions">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    return await ctx.db.insert("auctions", {
      title: "December Sale",
      status: "published",
      startTime: now - HOUR,
      endTime: now + HOUR,
      createdBy: ADMIN,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });
  });
}

/**
 * Inserts an open lot in a sale: opening price R500, own increment R50.
 *
 * @param t - Test context
 * @param auctionId - The sale
 * @param overrides - Field overrides
 * @returns The lot id
 */
async function insertLot(
  t: Ctx,
  auctionId: Id<"auctions">,
  overrides: Partial<Doc<"lots">> = {}
): Promise<Id<"lots">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("lots", {
      title: "John Deere 8R",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 1000,
      location: "Bloemfontein",
      reservePrice: 0,
      startingPrice: 500,
      currentPrice: 500,
      minIncrement: 50,
      sellerId: SELLER,
      status: "assigned",
      auctionId,
      lotNumber: 1,
      images: { additional: [] },
      createdAt: Date.now(),
      ...overrides,
    })
  );
}

/**
 * A sale with the given table (none when omitted) holding one lot.
 *
 * @param t - Test context
 * @param incrementTable - The sale's table
 * @returns The sale and lot ids
 */
async function world(
  t: Ctx,
  incrementTable?: IncrementBand[]
): Promise<{ auctionId: Id<"auctions">; lotId: Id<"lots"> }> {
  await seedPeople(t);
  const auctionId = await insertSale(t, { incrementTable });
  return { auctionId, lotId: await insertLot(t, auctionId) };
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
  vi.advanceTimersByTime(5000);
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

describe("bidding without a table", () => {
  it("keeps the lot's own increment", async () => {
    const t = makeContext();
    const { lotId } = await world(t);
    await bid(t, ALICE, lotId, 500);

    await expect(bid(t, BOB, lotId, 549)).rejects.toThrow(
      "Bid amount must be at least R550"
    );
    await bid(t, BOB, lotId, 550);

    expect(await leader(t, lotId)).toEqual({ price: 550, winner: BOB });
  });

  it("runs a proxy war on the lot's own increment", async () => {
    const t = makeContext();
    const { lotId } = await world(t);
    await bid(t, ALICE, lotId, 500, 1200);

    const result = await bid(t, BOB, lotId, 550, 3000);

    expect(await leader(t, lotId)).toEqual({ price: 1250, winner: BOB });
    expect(result.nextBidAmount).toBe(1300);
  });

  it("sends the lot's own increment to buyers", async () => {
    const t = makeContext();
    const { lotId } = await world(t);
    await bid(t, ALICE, lotId, 500);

    const detail = await as(t, ALICE).query(api.auctions.getLotById, { lotId });
    const overview = await as(t, ALICE).query(api.auctions.getMyBidsOverview);

    expect(detail?.minIncrement).toBe(50);
    expect(overview.bidding[0].minIncrement).toBe(50);
    expect(overview.bidding[0].nextMinBid).toBe(550);
  });
});

describe("manual bids with a table", () => {
  it("lets the first bid equal the opening price", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);

    await expect(bid(t, ALICE, lotId, 499)).rejects.toThrow(
      "First bid must be at least R500"
    );
    await bid(t, ALICE, lotId, 500);

    expect(await leader(t, lotId)).toEqual({ price: 500, winner: ALICE });
  });

  it("ignores the lot's smaller increment", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);
    await bid(t, ALICE, lotId, 500);

    await expect(bid(t, BOB, lotId, 550)).rejects.toThrow(
      "Bid amount must be at least R600"
    );
    await bid(t, BOB, lotId, 600);
  });

  it("ignores the lot's larger increment", async () => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await insertSale(t, { incrementTable: TABLE });
    const lotId = await insertLot(t, auctionId, { minIncrement: 5000 });
    await bid(t, ALICE, lotId, 500);

    await bid(t, BOB, lotId, 600);

    expect(await leader(t, lotId)).toEqual({ price: 600, winner: BOB });
  });

  it.each([
    [999, 1099],
    [1000, 1250],
    [4999, 5249],
    [5000, 6000],
  ])(
    "takes the band of a current price of R%i",
    async (current, minimumNext) => {
      const t = makeContext();
      const { lotId } = await world(t, TABLE);
      await bid(t, ALICE, lotId, current);

      await expect(bid(t, BOB, lotId, minimumNext - 1)).rejects.toThrow(
        `Bid amount must be at least R${String(minimumNext)}`
      );
      await bid(t, BOB, lotId, minimumNext);

      expect(await leader(t, lotId)).toEqual({
        price: minimumNext,
        winner: BOB,
      });
    }
  );
});

describe("proxy bids with a table", () => {
  it("answers a manual bid with the increment of that bid's band", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);
    await bid(t, ALICE, lotId, 500, 20_000);

    await bid(t, BOB, lotId, 1000);

    expect(await leader(t, lotId)).toEqual({ price: 1250, winner: ALICE });
  });

  it("crosses one band", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);
    await bid(t, ALICE, lotId, 500, 1200);

    const result = await bid(t, BOB, lotId, 600, 3000);

    // One R250 increment above Alice's maximum.
    expect(await leader(t, lotId)).toEqual({ price: 1450, winner: BOB });
    expect(result.nextBidAmount).toBe(1700);
  });

  it("crosses several bands when the new bidder has the higher maximum", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);
    await bid(t, ALICE, lotId, 500, 6000);

    const result = await bid(t, BOB, lotId, 600, 20_000);

    expect(await leader(t, lotId)).toEqual({ price: 7000, winner: BOB });
    expect(result.nextBidAmount).toBe(8000);
  });

  it("crosses several bands when the standing proxy has the higher maximum", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);
    await bid(t, ALICE, lotId, 500, 20_000);

    await bid(t, BOB, lotId, 600, 6000);

    expect(await leader(t, lotId)).toEqual({ price: 7000, winner: ALICE });
  });

  it("gives a tie to the earlier maximum, at that maximum", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);
    await bid(t, ALICE, lotId, 500, 6000);

    await bid(t, BOB, lotId, 600, 6000);

    expect(await leader(t, lotId)).toEqual({ price: 6000, winner: ALICE });
  });

  it("does not raise a maximum that cannot reach the next increment", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);
    await bid(t, ALICE, lotId, 500, 1200);

    // The next bid after R1 000 is R1 250, above Alice's maximum.
    await bid(t, BOB, lotId, 1000);

    expect(await leader(t, lotId)).toEqual({ price: 1000, winner: BOB });
  });

  it("stops the winner at their maximum when it is short of a full step", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);
    await bid(t, ALICE, lotId, 500, 5000);

    const result = await bid(t, BOB, lotId, 600, 5500);

    expect(await leader(t, lotId)).toEqual({ price: 5500, winner: BOB });
    expect(result.nextBidAmount).toBeNull();
  });

  it("returns the next bid of the new band to a leader with room left", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);

    const result = await bid(t, ALICE, lotId, 1000, 3000);

    expect(result.nextBidAmount).toBe(1250);
  });
});

describe("next-bid values sent to buyers", () => {
  it("sends the increment of the current price", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);
    await bid(t, ALICE, lotId, 1000);

    const detail = await as(t, ALICE).query(api.auctions.getLotById, { lotId });
    const overview = await as(t, ALICE).query(api.auctions.getMyBidsOverview);
    const list = await t.query(api.auctions.getActiveLots, {
      paginationOpts: { numItems: 10, cursor: null },
    });

    expect(detail?.minIncrement).toBe(250);
    expect(list.page[0]).toMatchObject({ minIncrement: 250 });
    expect(overview.bidding[0].minIncrement).toBe(250);
    expect(overview.bidding[0].nextMinBid).toBe(1250);
  });

  it("follows the sale the lot is in now", async () => {
    const t = makeContext();
    const { lotId } = await world(t, TABLE);
    const plain = await insertSale(t);
    const other = await insertSale(t, {
      incrementTable: [{ from: 0, increment: 2000 }],
    });
    await bid(t, ALICE, lotId, 1000);
    const shown = async () =>
      (await as(t, ALICE).query(api.auctions.getLotById, { lotId }))
        ?.minIncrement;

    await t.run(async (ctx) =>
      ctx.db.patch("lots", lotId, { auctionId: plain })
    );
    expect(await shown()).toBe(50);

    await t.run(async (ctx) =>
      ctx.db.patch("lots", lotId, { auctionId: other })
    );
    expect(await shown()).toBe(2000);
    await expect(bid(t, BOB, lotId, 2999)).rejects.toThrow(
      "Bid amount must be at least R3000"
    );
  });
});

describe("setting a sale's table", () => {
  const createArgs = () => ({
    title: "January Sale",
    startTime: Date.now() + HOUR,
    endTime: Date.now() + 2 * HOUR,
  });
  const stored = async (t: Ctx, auctionId: Id<"auctions">) =>
    (await t.run(async (ctx) => ctx.db.get("auctions", auctionId)))
      ?.incrementTable;
  const update = (
    t: Ctx,
    auctionId: Id<"auctions">,
    incrementTable: IncrementBand[] | null,
    subject = ADMIN
  ) =>
    as(t, subject).mutation(api.auctions.mutations.adminCrud.updateAuction, {
      auctionId,
      incrementTable,
    });

  it("creates a sale with no table by default", async () => {
    const t = makeContext();
    await seedPeople(t);

    const auctionId = await as(t, ADMIN).mutation(
      api.auctions.mutations.adminCrud.createAuction,
      createArgs()
    );

    expect(await stored(t, auctionId)).toBeUndefined();
  });

  it("stores, replaces and clears a table", async () => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await as(t, ADMIN).mutation(
      api.auctions.mutations.adminCrud.createAuction,
      { ...createArgs(), incrementTable: TABLE }
    );
    expect(await stored(t, auctionId)).toEqual(TABLE);

    await update(t, auctionId, [{ from: 0, increment: 10 }]);
    expect(await stored(t, auctionId)).toEqual([{ from: 0, increment: 10 }]);

    await update(t, auctionId, null);
    expect(await stored(t, auctionId)).toBeUndefined();
  });

  it("refuses an invalid table on create and update", async () => {
    const t = makeContext();
    await seedPeople(t);
    const invalid = [{ from: 10, increment: 10 }];

    await expect(
      as(t, ADMIN).mutation(api.auctions.mutations.adminCrud.createAuction, {
        ...createArgs(),
        incrementTable: invalid,
      })
    ).rejects.toThrow("start at R0");

    const auctionId = await insertSale(t, { status: "draft" });
    await expect(update(t, auctionId, invalid)).rejects.toThrow("start at R0");
    await expect(update(t, auctionId, [])).rejects.toThrow("at least one band");
  });

  it("refuses anyone who is not an admin", async () => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await insertSale(t, { status: "draft" });

    for (const subject of [ALICE, SELLER]) {
      await expect(update(t, auctionId, TABLE, subject)).rejects.toThrow();
      await expect(
        as(t, subject).mutation(
          api.auctions.mutations.adminCrud.createAuction,
          { ...createArgs(), incrementTable: TABLE }
        )
      ).rejects.toThrow();
    }
    await expect(
      t.mutation(api.auctions.mutations.adminCrud.updateAuction, {
        auctionId,
        incrementTable: TABLE,
      })
    ).rejects.toThrow();
    expect(await stored(t, auctionId)).toBeUndefined();
  });

  it.each<[string, () => Partial<Doc<"auctions">>]>([
    ["a draft sale", () => ({ status: "draft" })],
    [
      "a published sale that has not opened",
      () => ({ startTime: Date.now() + 60_000 }),
    ],
  ])("allows a change to %s", async (_, overrides) => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await insertSale(t, overrides());

    await update(t, auctionId, TABLE);

    expect(await stored(t, auctionId)).toEqual(TABLE);
  });

  it.each<[string, () => Partial<Doc<"auctions">>]>([
    ["is open", () => ({})],
    ["opens this moment", () => ({ startTime: Date.now() })],
    ["is closed", () => ({ status: "closed" })],
  ])("refuses a change once the sale %s", async (_, overrides) => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await insertSale(t, {
      incrementTable: TABLE,
      ...overrides(),
    });

    for (const next of [[{ from: 0, increment: 10 }], null]) {
      await expect(update(t, auctionId, next)).rejects.toThrow(
        "cannot change once bidding has opened"
      );
    }
    expect(await stored(t, auctionId)).toEqual(TABLE);
  });

  it("refuses adding a table to an open sale without one", async () => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await insertSale(t);

    await expect(update(t, auctionId, TABLE)).rejects.toThrow(
      "cannot change once bidding has opened"
    );
  });

  it("still edits an open sale that sends the table it already has", async () => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await insertSale(t, { incrementTable: TABLE });

    await as(t, ADMIN).mutation(
      api.auctions.mutations.adminCrud.updateAuction,
      { auctionId, title: "Renamed", incrementTable: TABLE }
    );
    await update(t, await insertSale(t), null);

    expect(await stored(t, auctionId)).toEqual(TABLE);
  });
});

describe("reading a sale's table back", () => {
  it("gives it to admins only", async () => {
    const t = makeContext();
    const { auctionId } = await world(t, TABLE);
    const plain = await insertSale(t);
    const admin = as(t, ADMIN);

    const one = await admin.query(api.auctions.getAuctionById, { auctionId });
    const all = await admin.query(api.auctions.getAllAuctions, {});
    const sale = await t.query(api.auctions.getPublishedAuction, { auctionId });
    const gallery = await t.query(api.auctions.getPublishedAuctions, {
      paginationOpts: { numItems: 10, cursor: null },
    });

    expect(one?.incrementTable).toEqual(TABLE);
    expect(all.find((a) => a._id === auctionId)?.incrementTable).toEqual(TABLE);
    expect(all.find((a) => a._id === plain)?.incrementTable).toBeUndefined();
    expect(sale).not.toHaveProperty("incrementTable");
    expect(gallery.page).toHaveLength(2);
    for (const row of gallery.page) {
      expect(row).not.toHaveProperty("incrementTable");
    }
    await expect(
      as(t, ALICE).query(api.auctions.getAuctionById, { auctionId })
    ).rejects.toThrow();
  });
});
