/// <reference types="vite/client" />

/**
 * Staggered lot closing against an in-memory Convex backend: a sale with a gap
 * closes its lots one by one in lot-number order, and every reader of a lot's
 * close time agrees. A sale without a gap behaves as before.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { listLiveAuctions } from "./engagement";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const SELLER = "user_seller";
const ALICE = "user_alice";
const BOB = "user_bob";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** Gap used by the staggered sales: five minutes. */
const GAP_SECONDS = 300;
const GAP = GAP_SECONDS * SECOND;
/** A daytime SAST moment, so push quiet hours do not apply. */
const NOW = Date.UTC(2026, 11, 9, 8, 0);

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * Seeds an admin, a seller and two verified buyers, with deposits off.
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
 * Inserts a published sale that opened an hour ago and ends in an hour.
 *
 * @param t - Test context
 * @param overrides - Field overrides
 * @returns The sale id
 */
async function insertSale(
  t: Ctx,
  overrides: Partial<Doc<"auctions">> = {}
): Promise<Id<"auctions">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("auctions", {
      title: "December Sale",
      location: "Bloemfontein",
      status: "published",
      startTime: NOW - HOUR,
      endTime: NOW + HOUR,
      createdBy: ADMIN,
      createdAt: NOW,
      updatedAt: NOW,
      ...overrides,
    })
  );
}

/**
 * Inserts an open lot in a sale.
 *
 * @param t - Test context
 * @param auctionId - The sale
 * @param lotNumber - Its number, or undefined for none
 * @param overrides - Field overrides
 * @returns The lot id
 */
async function insertLot(
  t: Ctx,
  auctionId: Id<"auctions">,
  lotNumber: number | undefined,
  overrides: Partial<Doc<"lots">> = {}
): Promise<Id<"lots">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("lots", {
      title: `Tractor ${String(lotNumber)}`,
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 1000,
      location: "Bloemfontein",
      reservePrice: 0,
      startingPrice: 500,
      currentPrice: 500,
      minIncrement: 100,
      sellerId: SELLER,
      status: "assigned",
      auctionId,
      lotNumber,
      images: { additional: [] },
      createdAt: Date.now(),
      ...overrides,
    })
  );
}

/**
 * A sale holding lots 1 to 3.
 *
 * @param t - Test context
 * @param lotCloseGapSeconds - The sale's gap, or undefined for none
 * @returns The sale and lot ids
 */
async function world(t: Ctx, lotCloseGapSeconds?: number) {
  await seedPeople(t);
  const auctionId = await insertSale(t, { lotCloseGapSeconds });
  const lots = [
    await insertLot(t, auctionId, 1),
    await insertLot(t, auctionId, 2),
    await insertLot(t, auctionId, 3),
  ] as const;
  return { auctionId, lots };
}

/**
 * Places a bid as `subject`.
 *
 * @param t - Test context
 * @param subject - The bidder
 * @param lotId - The lot
 * @param amount - The bid
 * @returns The mutation result
 */
async function bid(t: Ctx, subject: string, lotId: Id<"lots">, amount: number) {
  return await as(t, subject).mutation(
    api.auctions.mutations.bidding.placeBid,
    { lotId, amount }
  );
}

const readLot = (t: Ctx, lotId: Id<"lots">) =>
  t.run(async (ctx) => ctx.db.get("lots", lotId));

const readSale = (t: Ctx, auctionId: Id<"auctions">) =>
  t.run(async (ctx) => ctx.db.get("auctions", auctionId));

const statuses = async (t: Ctx, lotIds: readonly Id<"lots">[]) =>
  await Promise.all(
    lotIds.map(async (id) => (await readLot(t, id))?.status ?? "missing")
  );

const settle = (t: Ctx) =>
  t.mutation(internal.auctions.internal.settleExpiredLots, {});

describe("settlement", () => {
  it("without a gap, settles every lot and closes the sale at its end", async () => {
    const t = makeContext();
    const { auctionId, lots } = await world(t);

    vi.setSystemTime(NOW + HOUR - 1);
    await settle(t);
    expect(await statuses(t, lots)).toEqual([
      "assigned",
      "assigned",
      "assigned",
    ]);

    vi.setSystemTime(NOW + HOUR);
    await settle(t);
    expect(await statuses(t, lots)).toEqual(["unsold", "unsold", "unsold"]);
    expect((await readSale(t, auctionId))?.status).toBe("closed");
  });

  it("with a gap, settles lots one by one and closes the sale after the last", async () => {
    const t = makeContext();
    const { auctionId, lots } = await world(t, GAP_SECONDS);

    vi.setSystemTime(NOW + HOUR);
    await settle(t);
    expect(await statuses(t, lots)).toEqual(["unsold", "assigned", "assigned"]);
    expect((await readSale(t, auctionId))?.status).toBe("published");

    vi.setSystemTime(NOW + HOUR + GAP - 1);
    await settle(t);
    expect(await statuses(t, lots)).toEqual(["unsold", "assigned", "assigned"]);

    vi.setSystemTime(NOW + HOUR + GAP);
    await settle(t);
    expect(await statuses(t, lots)).toEqual(["unsold", "unsold", "assigned"]);
    expect((await readSale(t, auctionId))?.status).toBe("published");

    vi.setSystemTime(NOW + HOUR + 2 * GAP);
    await settle(t);
    expect(await statuses(t, lots)).toEqual(["unsold", "unsold", "unsold"]);
    expect((await readSale(t, auctionId))?.status).toBe("closed");
  });

  it("keeps a lot's slot when an earlier number is missing", async () => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await insertSale(t, { lotCloseGapSeconds: GAP_SECONDS });
    const unnumbered = await insertLot(t, auctionId, undefined);
    const third = await insertLot(t, auctionId, 3);

    vi.setSystemTime(NOW + HOUR);
    await settle(t);
    expect(await statuses(t, [unnumbered, third])).toEqual([
      "unsold",
      "assigned",
    ]);

    vi.setSystemTime(NOW + HOUR + 2 * GAP);
    await settle(t);
    expect(await statuses(t, [third])).toEqual(["unsold"]);
  });
});

describe("settlement reads and failures", () => {
  it("does not retry a lot whose own close has not come", async () => {
    const t = makeContext();
    const { lots } = await world(t, GAP_SECONDS);
    await t.run(async (ctx) => {
      await ctx.db.insert("settlementFailures", {
        lotId: lots[1],
        error: "Boom",
        firstFailedAt: NOW,
        lastFailedAt: NOW,
        checkedAt: NOW,
        attempts: 1,
      });
    });
    vi.setSystemTime(NOW + HOUR + SECOND);

    const retried = await as(t, ADMIN).mutation(
      api.admin.settlementFailures.retry,
      { lotId: lots[1] }
    );
    expect(retried.outcome).toBe("not_due");
    expect(await statuses(t, [lots[1]])).toEqual(["assigned"]);
  });

  it("stays within the limits for several staggered sales at once", async () => {
    const t = convexTest({ schema, modules, transactionLimits: true });
    await seedPeople(t);
    const lotIds: Id<"lots">[] = [];
    for (let sale = 0; sale < 8; sale++) {
      const auctionId = await insertSale(t, {
        lotCloseGapSeconds: GAP_SECONDS,
      });
      lotIds.push(await insertLot(t, auctionId, 1));
      await insertLot(t, auctionId, 40);
    }
    vi.setSystemTime(NOW + HOUR);

    await settle(t);

    expect(await statuses(t, lotIds)).toEqual(Array(8).fill("unsold"));
  });
});

describe("bidding and soft close", () => {
  it("takes bids on a later lot after the sale's end time, not on an earlier one", async () => {
    const t = makeContext();
    const { lots } = await world(t, GAP_SECONDS);

    vi.setSystemTime(NOW + HOUR + SECOND);
    await expect(bid(t, ALICE, lots[0], 500)).rejects.toThrow("Auction ended");
    await bid(t, ALICE, lots[1], 500);

    expect((await readLot(t, lots[1]))?.currentPrice).toBe(500);
    // Well before its own close: no extension.
    expect((await readLot(t, lots[1]))?.extendedEndTime).toBeUndefined();
  });

  it("extends only the lot bid on, even past the next lot's close", async () => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await insertSale(t, { lotCloseGapSeconds: 30 });
    const first = await insertLot(t, auctionId, 1);
    const second = await insertLot(t, auctionId, 2);

    const bidAt = NOW + HOUR - SECOND;
    vi.setSystemTime(bidAt);
    await bid(t, ALICE, first, 500);

    expect((await readLot(t, first))?.extendedEndTime).toBe(bidAt + 2 * MINUTE);
    expect((await readLot(t, second))?.extendedEndTime).toBeUndefined();

    // Lot 2 keeps its own close and settles first.
    vi.setSystemTime(NOW + HOUR + 30 * SECOND);
    await settle(t);
    expect(await statuses(t, [first, second])).toEqual(["assigned", "unsold"]);
    expect((await readSale(t, auctionId))?.status).toBe("published");

    vi.setSystemTime(bidAt + 2 * MINUTE);
    await settle(t);
    expect(await statuses(t, [first])).toEqual(["sold"]);
    expect((await readSale(t, auctionId))?.status).toBe("closed");
  });

  it("extends a later lot near its own close", async () => {
    const t = makeContext();
    const { lots } = await world(t, GAP_SECONDS);

    const bidAt = NOW + HOUR + GAP - SECOND;
    vi.setSystemTime(bidAt);
    await bid(t, ALICE, lots[1], 500);

    expect((await readLot(t, lots[1]))?.extendedEndTime).toBe(
      bidAt + 2 * MINUTE
    );
    expect((await readLot(t, lots[2]))?.extendedEndTime).toBeUndefined();
  });
});

describe("the close time buyers are sent", () => {
  it("is each lot's own on every screen", async () => {
    const t = makeContext();
    const { auctionId, lots } = await world(t, GAP_SECONDS);
    const closes = [NOW + HOUR, NOW + HOUR + GAP, NOW + HOUR + 2 * GAP];

    const detail = await t.query(api.auctions.queries.browse.getLotById, {
      lotId: lots[1],
    });
    expect(detail?.auctionEndTime).toBe(closes[1]);

    const share = await t.query(api.share.getLotShare, { lotId: lots[2] });
    expect(share?.closeTime).toBe(closes[2]);

    const headline = await t.query(
      api.auctions.queries.lotPage.getLotHeadline,
      { lotId: lots[2] }
    );
    expect(headline?.closesAt).toBe(closes[2]);

    const home = await t.query(api.auctions.queries.homeLots.getHomeLots, {
      auctionIds: [auctionId],
    });
    expect(home.lots.map((lot) => lot.effectiveEndTime)).toEqual(closes);

    const event = await t.query(api.auctions.queries.eventLots.getEventLots, {
      auctionId,
    });
    expect(event.lots.map((lot) => lot.effectiveEndTime)).toEqual(closes);

    const listings = await as(t, SELLER).query(api.myListings.listMyLots, {
      filter: "all",
      limit: 10,
    });
    expect(listings.rows.map((row) => row.closesAt).sort()).toEqual(closes);
  });

  it("is the last lot's close on the sale", async () => {
    const t = makeContext();
    const { auctionId } = await world(t, GAP_SECONDS);
    const last = NOW + HOUR + 2 * GAP;

    const header = await t.query(
      api.auctions.queries.events.getPublishedAuction,
      { auctionId }
    );
    expect(header?.endTime).toBe(NOW + HOUR);
    expect(header?.effectiveEndTime).toBe(last);

    const list = await t.query(
      api.auctions.queries.events.getPublishedAuctions,
      { paginationOpts: { numItems: 10, cursor: null } }
    );
    expect(list.page[0]?.effectiveEndTime).toBe(last);
    expect(list.page[0]?.lastLotCloseTime).toBe(last);

    const share = await t.query(api.share.getSaleShare, { auctionId });
    expect(share?.effectiveEndTime).toBe(last);

    // The gap itself is for admins only.
    expect(header).not.toHaveProperty("lotCloseGapSeconds");
    expect(list.page[0]).not.toHaveProperty("lotCloseGapSeconds");
    const admin = await as(t, ADMIN).query(
      api.auctions.queries.events.getAuctionById,
      { auctionId }
    );
    expect(admin?.lotCloseGapSeconds).toBe(GAP_SECONDS);
  });

  it("is unchanged for a sale without a gap", async () => {
    const t = makeContext();
    const { auctionId, lots } = await world(t);

    const detail = await t.query(api.auctions.queries.browse.getLotById, {
      lotId: lots[2],
    });
    expect(detail?.auctionEndTime).toBe(NOW + HOUR);

    const list = await t.query(
      api.auctions.queries.events.getPublishedAuctions,
      { paginationOpts: { numItems: 10, cursor: null } }
    );
    expect(list.page[0]?.effectiveEndTime).toBe(NOW + HOUR);
    expect(list.page[0]).not.toHaveProperty("lastLotCloseTime");

    const header = await t.query(
      api.auctions.queries.events.getPublishedAuction,
      { auctionId }
    );
    expect(header?.effectiveEndTime).toBe(NOW + HOUR);
  });

  it("keeps the sale live and its closed lots out after its end time", async () => {
    const t = makeContext();
    const { auctionId, lots } = await world(t, GAP_SECONDS);
    vi.setSystemTime(NOW + HOUR + SECOND);

    const active = await t.query(api.auctions.queries.browse.getActiveLots, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(active.page.map((lot) => lot._id).sort()).toEqual(
      [lots[1], lots[2]].sort()
    );

    const home = await t.query(api.auctions.queries.homeLots.getHomeLots, {
      auctionIds: [auctionId],
    });
    expect(home.lots.map((lot) => lot._id)).toEqual([lots[1], lots[2]]);

    const live = await t.run(async (ctx) => listLiveAuctions(ctx, Date.now()));
    expect(live.map((sale) => sale._id)).toEqual([auctionId]);
    const shared = await t.query(api.share.getHomeShare, { now: Date.now() });
    expect(shared?.phase).toBe("live");

    const dashboard = await as(t, ADMIN).query(
      api.admin.dashboard.getLiveNow,
      {}
    );
    expect(dashboard.closingSoon[0]).toMatchObject({
      auctionId,
      openLots: 2,
      closesAt: NOW + HOUR + GAP,
    });
  });
});

describe("closing-soon alerts", () => {
  it("alerts each lot within an hour of its own close", async () => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await insertSale(t, {
      endTime: NOW + 30 * MINUTE,
      lotCloseGapSeconds: 600,
    });
    const first = await insertLot(t, auctionId, 1);
    // Closes 70 minutes from now.
    const fifth = await insertLot(t, auctionId, 5);
    await t.run(async (ctx) => {
      await ctx.db.insert("settings", {
        key: "watch_alerts_enabled",
        value: true,
        updatedAt: NOW,
      });
      for (const lotId of [first, fifth]) {
        await ctx.db.insert("watchlist", { userId: ALICE, lotId });
      }
    });
    const notified = async (lotId: Id<"lots">) =>
      (await readLot(t, lotId))?.closingSoonNotifiedAt !== undefined;

    await t.mutation(internal.cronWork.closingSoonAlerts, {});
    expect(await notified(first)).toBe(true);
    expect(await notified(fifth)).toBe(false);

    // After the sale's end time, the later lot's close comes into the window.
    vi.setSystemTime(NOW + 31 * MINUTE);
    await t.mutation(internal.cronWork.closingSoonAlerts, {});
    expect(await notified(fifth)).toBe(true);
    const notices = await t.run(async (ctx) =>
      ctx.db.query("notifications").collect()
    );
    expect(notices.map((row) => row.snapshot?.closesAt).sort()).toEqual([
      NOW + 30 * MINUTE,
      NOW + 70 * MINUTE,
    ]);
  });
});

describe("setting the gap", () => {
  const NEW_SALE = {
    title: "February Sale",
    startTime: NOW + 24 * HOUR,
    endTime: NOW + 48 * HOUR,
  };
  const create = (t: Ctx, extra: { lotCloseGapSeconds?: number } = {}) =>
    as(t, ADMIN).mutation(api.auctions.mutations.adminCrud.createAuction, {
      ...NEW_SALE,
      ...extra,
    });
  const update = (
    t: Ctx,
    auctionId: Id<"auctions">,
    fields: {
      lotCloseGapSeconds?: number | null;
      endTime?: number;
      title?: string;
    }
  ) =>
    as(t, ADMIN).mutation(api.auctions.mutations.adminCrud.updateAuction, {
      auctionId,
      ...fields,
    });
  const gapOf = async (t: Ctx, auctionId: Id<"auctions">) =>
    (await readSale(t, auctionId))?.lotCloseGapSeconds;

  it("is off unless an admin sets it, and can be removed again", async () => {
    const t = makeContext();
    await seedPeople(t);

    const plain = await create(t);
    expect(await gapOf(t, plain)).toBeUndefined();

    await update(t, plain, { lotCloseGapSeconds: 60 });
    expect(await gapOf(t, plain)).toBe(60);
    await update(t, plain, { title: "Renamed" });
    expect(await gapOf(t, plain)).toBe(60);
    await update(t, plain, { lotCloseGapSeconds: null });
    expect(await gapOf(t, plain)).toBeUndefined();
  });

  it.each([0, -1, 1.5, 601])("refuses a gap of %d seconds", async (gap) => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await create(t);

    await expect(create(t, { lotCloseGapSeconds: gap })).rejects.toThrow(
      "whole number of seconds"
    );
    await expect(
      update(t, auctionId, { lotCloseGapSeconds: gap })
    ).rejects.toThrow("whole number of seconds");
  });

  it("can change before bidding opens but not after", async () => {
    const t = makeContext();
    await seedPeople(t);
    const upcoming = await insertSale(t, { startTime: NOW + MINUTE });
    const open = await insertSale(t, { lotCloseGapSeconds: 60 });
    const closed = await insertSale(t, { status: "closed" });

    await update(t, upcoming, { lotCloseGapSeconds: 60 });
    expect(await gapOf(t, upcoming)).toBe(60);

    for (const [auctionId, gap] of [
      [open, 120],
      [open, null],
      [closed, 60],
    ] as const) {
      await expect(
        update(t, auctionId, { lotCloseGapSeconds: gap })
      ).rejects.toThrow(
        "The closing gap cannot change once bidding has opened."
      );
    }
    // Sending the stored gap back with other edits is not a change.
    await update(t, open, { lotCloseGapSeconds: 60, title: "Renamed" });
  });

  it("refuses anyone but an admin", async () => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await insertSale(t, { startTime: NOW + MINUTE });

    for (const subject of [ALICE, SELLER]) {
      await expect(
        as(t, subject).mutation(
          api.auctions.mutations.adminCrud.updateAuction,
          { auctionId, lotCloseGapSeconds: 60 }
        )
      ).rejects.toThrow("Admin privileges required");
      await expect(
        as(t, subject).mutation(
          api.auctions.mutations.adminCrud.createAuction,
          { ...NEW_SALE, lotCloseGapSeconds: 60 }
        )
      ).rejects.toThrow("Admin privileges required");
    }
    expect(await gapOf(t, auctionId)).toBeUndefined();
  });
});

describe("admin changes to a staggered sale", () => {
  const extend = (t: Ctx, auctionId: Id<"auctions">, endTime: number) =>
    as(t, ADMIN).mutation(api.auctions.mutations.adminCrud.updateAuction, {
      auctionId,
      endTime,
    });

  it("moves every unextended lot with the sale's end time", async () => {
    const t = makeContext();
    const { auctionId, lots } = await world(t, GAP_SECONDS);

    await extend(t, auctionId, NOW + 2 * HOUR);

    const share = await t.query(api.share.getLotShare, { lotId: lots[2] });
    expect(share?.closeTime).toBe(NOW + 2 * HOUR + 2 * GAP);
  });

  it("drops an extension the new close overtakes and keeps a later one", async () => {
    const t = makeContext();
    await seedPeople(t);
    const auctionId = await insertSale(t, { lotCloseGapSeconds: GAP_SECONDS });
    const overtaken = await insertLot(t, auctionId, 2, {
      extendedEndTime: NOW + HOUR + GAP + MINUTE,
    });
    const later = await insertLot(t, auctionId, 1, {
      extendedEndTime: NOW + 3 * HOUR,
    });

    // Lot 1 would close at the new end time, before its extension.
    await expect(extend(t, auctionId, NOW + 2 * HOUR)).rejects.toThrow(
      "Closing time cannot be before a lot's extended closing time."
    );
    await t.run(async (ctx) => {
      await ctx.db.delete("lots", later);
    });
    await extend(t, auctionId, NOW + HOUR + 2 * MINUTE);

    expect((await readLot(t, overtaken))?.extendedEndTime).toBeUndefined();
  });

  it("removes a later lot after the sale's end time only while it is open", async () => {
    const t = makeContext();
    const { auctionId, lots } = await world(t, GAP_SECONDS);
    vi.setSystemTime(NOW + HOUR + SECOND);
    const unassign = (lotId: Id<"lots">) =>
      as(t, ADMIN).mutation(api.auctions.mutations.assignment.unassignLot, {
        lotId,
        auctionId,
      });

    await expect(unassign(lots[0])).rejects.toThrow(
      "This lot has reached closing and cannot be removed."
    );
    await unassign(lots[1]);

    // The others do not move.
    const share = await t.query(api.share.getLotShare, { lotId: lots[2] });
    expect(share?.closeTime).toBe(NOW + HOUR + 2 * GAP);
  });

  it("can close the whole sale early", async () => {
    const t = makeContext();
    const { auctionId, lots } = await world(t, GAP_SECONDS);

    await as(t, ADMIN).mutation(
      api.auctions.mutations.adminCrud.closeAuctionContainer,
      { auctionId }
    );

    expect(await statuses(t, lots)).toEqual(["unsold", "unsold", "unsold"]);
    expect((await readSale(t, auctionId))?.status).toBe("closed");
  });
});
