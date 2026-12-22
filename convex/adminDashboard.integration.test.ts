/// <reference types="vite/client" />

/**
 * The admin Today reads against an in-memory Convex backend, called through
 * `api.*` so the argument and return validators run. Time-dependent rules pin
 * the clock with `vi.setSystemTime`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { QUEUE_READERS } from "./admin/dashboardReaders";
import {
  DRAFT_PHOTO_BUDGET,
  DRAFT_SALES_CHECKED,
} from "./auctions/saleBuilder";
import { QUEUE_KEYS, type QueueKey } from "./lib/dashboardQueues";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const BUYER = "user_buyer";
const SELLER = "user_seller";
const DAY = 24 * 60 * 60 * 1000;

// Epoch ms of a SAST wall-clock time (SAST is UTC+2 all year).
const sast = (
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): number => Date.UTC(year, month - 1, day, hour - 2, minute, second, ms);

/** Wed 2 Dec 2026, 12:00 SAST. */
const CLOCK = sast(2026, 12, 2, 12);

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;
const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(CLOCK);
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Seeds an admin, a buyer with private details and a seller.
 *
 * @param t - Test context
 */
async function seedUsers(t: Ctx): Promise<void> {
  await t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("profiles", {
      userId: ADMIN,
      role: "admin",
      isVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("profiles", {
      userId: BUYER,
      role: "buyer",
      isVerified: true,
      name: "Private Buyer Name",
      phoneNumber: "ENCRYPTED-PHONE-0825550147",
      streetAddress: "ENCRYPTED-ADDRESS-1-Main-Road",
      idNumber: "ENCRYPTED-ID-8001015009087",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("profiles", {
      userId: SELLER,
      role: "seller",
      isVerified: true,
      createdAt: now,
      updatedAt: now,
    });
  });
}

/**
 * Sets one platform setting.
 *
 * @param t - Test context
 * @param key - Setting key
 * @param value - Setting value
 */
async function setSetting(
  t: Ctx,
  key: string,
  value: number | string
): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("settings", { key, value, updatedAt: Date.now() });
  });
}

/**
 * Inserts a lot.
 *
 * @param t - Test context
 * @param overrides - Field overrides
 * @returns The lot id
 */
async function insertLot(
  t: Ctx,
  overrides: Partial<Doc<"lots">> = {}
): Promise<Id<"lots">> {
  return await t.run(async (ctx) => {
    return await ctx.db.insert("lots", {
      title: "John Deere 8R",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 1000,
      location: "Bloemfontein",
      reservePrice: 5000,
      startingPrice: 1000,
      currentPrice: 1000,
      minIncrement: 100,
      sellerId: SELLER,
      status: "approved",
      images: { additional: [] },
      createdAt: Date.now(),
      ...overrides,
    });
  });
}

/**
 * Inserts a sale.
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
      title: "Summer equipment sale",
      status: "published",
      startTime: now - DAY,
      endTime: now + 2 * 60 * 60 * 1000,
      createdBy: ADMIN,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });
  });
}

/**
 * Reads the Today queues as the admin and returns one queue by key.
 *
 * @param t - Test context
 * @param key - The queue
 * @returns The queue summary
 */
async function queueOf(t: Ctx, key: QueueKey) {
  const result = await as(t, ADMIN).query(
    api.admin.dashboard.getTodayQueues,
    {}
  );
  const row = result.queues.find((queue) => queue.key === key);
  if (row === undefined) throw new Error(`Queue ${key} is missing`);
  return row;
}

describe("access", () => {
  it.each([
    ["getTodayQueues", api.admin.dashboard.getTodayQueues],
    ["getLiveNow", api.admin.dashboard.getLiveNow],
    ["getBidsToday", api.admin.dashboard.getBidsToday],
    ["getBusinessComparison", api.admin.dashboard.getBusinessComparison],
  ])("%s rejects a signed-out caller", async (_name, fn) => {
    const t = makeContext();
    await seedUsers(t);
    await expect(t.query(fn, {})).rejects.toThrow(/Not authenticated/);
  });

  it.each([
    ["getTodayQueues", api.admin.dashboard.getTodayQueues],
    ["getLiveNow", api.admin.dashboard.getLiveNow],
    ["getBidsToday", api.admin.dashboard.getBidsToday],
    ["getBusinessComparison", api.admin.dashboard.getBusinessComparison],
  ])("%s rejects a non-admin caller", async (_name, fn) => {
    const t = makeContext();
    await seedUsers(t);
    await expect(as(t, BUYER).query(fn, {})).rejects.toThrow(/Not authorized/);
    await expect(as(t, SELLER).query(fn, {})).rejects.toThrow(/Not authorized/);
  });
});

describe("getTodayQueues: empty and shape", () => {
  it("is all clear on an empty database, with a known zero for every queue", async () => {
    const t = makeContext();
    await seedUsers(t);
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getTodayQueues,
      {}
    );
    expect(result.allClear).toBe(true);
    expect(result.unavailable).toEqual([]);
    expect(result.queues.map((q) => q.key).sort()).toEqual(
      [...QUEUE_KEYS].sort()
    );
    for (const queue of result.queues) {
      expect(queue.count).toBe(0);
      expect(queue.capped).toBe(false);
      expect(queue.oldestAt).toBeNull();
      expect(queue.overdueCount).toBe(0);
      expect(queue.dueTodayCount).toBe(0);
    }
  });

  it("leaves out a queue whose read failed and is never all clear then", async () => {
    const t = makeContext();
    await seedUsers(t);
    const entry = QUEUE_READERS.find(({ key }) => key === "lotReports");
    if (entry === undefined) throw new Error("lotReports reader is missing");
    const original = entry.read;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Object.assign(entry, {
      read: () => Promise.reject(new Error("read limit")),
    });
    try {
      const result = await as(t, ADMIN).query(
        api.admin.dashboard.getTodayQueues,
        {}
      );
      expect(result.unavailable).toEqual(["lotReports"]);
      expect(result.queues.some((q) => q.key === "lotReports")).toBe(false);
      expect(result.queues).toHaveLength(QUEUE_KEYS.length - 1);
      expect(result.allClear).toBe(false);
    } finally {
      Object.assign(entry, { read: original });
      warn.mockRestore();
    }
  });

  it("is not all clear when any queue has work", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supportTickets", {
        userId: BUYER,
        subject: "Help",
        message: "Please help",
        status: "open",
        createdAt: CLOCK - 5 * 60 * 60 * 1000,
        updatedAt: CLOCK,
      });
    });
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getTodayQueues,
      {}
    );
    expect(result.allClear).toBe(false);
    expect(result.queues[0]?.key).toBe("supportTickets");
  });

  it("returns only ids, counts and timestamps (no private details)", async () => {
    const t = makeContext();
    await seedUsers(t);
    const lotId = await insertLot(t, {
      status: "pending_review",
      submittedAt: CLOCK - 3 * DAY,
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("lotPayments", {
        lotId,
        buyerId: BUYER,
        sellerId: SELLER,
        reference: "AB-REF-12345",
        bid: 1000,
        premium: 120,
        vat: 18,
        total: 1138,
        depositCredit: 0,
        amountDue: 1138,
        status: "paid_claimed",
        payBy: CLOCK + DAY,
        createdAt: CLOCK - DAY,
        updatedAt: CLOCK - DAY,
        paidClaimedAt: CLOCK - 60_000,
      });
      await ctx.db.insert("supportTickets", {
        userId: BUYER,
        subject: "Secret subject line",
        message: "Secret message body",
        status: "open",
        createdAt: CLOCK - 1000,
        updatedAt: CLOCK,
      });
    });
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getTodayQueues,
      {}
    );
    const allowed = new Set([
      "key",
      "count",
      "capped",
      "oldestAt",
      "oldestDueAt",
      "overdueCount",
      "dueTodayCount",
      "legacyUntimed",
      "readinessUnchecked",
      "blocked",
    ]);
    for (const queue of result.queues) {
      for (const field of Object.keys(queue))
        expect(allowed.has(field)).toBe(true);
    }
    const text = JSON.stringify(result);
    for (const secret of [
      "Private Buyer Name",
      "ENCRYPTED",
      "AB-REF-12345",
      "Secret",
      BUYER,
      SELLER,
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});

describe("getTodayQueues: lots awaiting review", () => {
  it("counts overdue, due today and waiting lots against the SA business-day deadline", async () => {
    const t = makeContext();
    await seedUsers(t);
    const friday = sast(2026, 11, 27, 11);
    await insertLot(t, { status: "pending_review", submittedAt: friday });
    await insertLot(t, {
      status: "pending_review",
      submittedAt: sast(2026, 11, 30, 10),
    });
    await insertLot(t, {
      status: "pending_review",
      submittedAt: sast(2026, 12, 1, 10),
    });
    const row = await queueOf(t, "lotReview");
    expect(row.count).toBe(3);
    expect(row.oldestAt).toBe(friday);
    // Friday + 2 business days closes Tuesday 1 Dec at 23:59:59.999 SAST.
    expect(row.oldestDueAt).toBe(sast(2026, 12, 1, 23, 59, 59, 999));
    expect(row.overdueCount).toBe(1);
    expect(row.dueTodayCount).toBe(1);
    expect(row.legacyUntimed).toBe(0);
  });

  it("turns from due today to overdue at SAST midnight", async () => {
    const t = makeContext();
    await seedUsers(t);
    // Monday 30 Nov + 2 business days: due Wednesday 2 Dec, end of day.
    await insertLot(t, {
      status: "pending_review",
      submittedAt: sast(2026, 11, 30, 10),
    });
    vi.setSystemTime(sast(2026, 12, 2, 23, 59, 59, 999));
    const lastMoment = await queueOf(t, "lotReview");
    expect(lastMoment.dueTodayCount).toBe(1);
    expect(lastMoment.overdueCount).toBe(0);
    vi.setSystemTime(sast(2026, 12, 3, 0, 0));
    const midnight = await queueOf(t, "lotReview");
    expect(midnight.dueTodayCount).toBe(0);
    expect(midnight.overdueCount).toBe(1);
  });

  it("skips the weekend when counting the deadline", async () => {
    const t = makeContext();
    await seedUsers(t);
    // Friday 15:00: Mon is day 1, Tue is day 2.
    await insertLot(t, {
      status: "pending_review",
      submittedAt: sast(2026, 11, 27, 15),
    });
    for (const when of [
      sast(2026, 11, 28, 12), // Saturday
      sast(2026, 11, 29, 12), // Sunday
      sast(2026, 11, 30, 12), // Monday
    ]) {
      vi.setSystemTime(when);
      const row = await queueOf(t, "lotReview");
      expect(row.overdueCount).toBe(0);
      expect(row.dueTodayCount).toBe(0);
    }
    vi.setSystemTime(sast(2026, 12, 1, 12));
    expect((await queueOf(t, "lotReview")).dueTodayCount).toBe(1);
    vi.setSystemTime(sast(2026, 12, 2, 0, 0));
    expect((await queueOf(t, "lotReview")).overdueCount).toBe(1);
  });

  it("skips a South African public holiday", async () => {
    const t = makeContext();
    await seedUsers(t);
    await setSetting(t, "lot_approval_business_days", 1);
    // Wed 23 Sep 2026; Thu 24 Sep is Heritage Day, so the deadline is Fri 25 Sep.
    await insertLot(t, {
      status: "pending_review",
      submittedAt: sast(2026, 9, 23, 10),
    });
    vi.setSystemTime(sast(2026, 9, 24, 12));
    const onHoliday = await queueOf(t, "lotReview");
    expect(onHoliday.overdueCount).toBe(0);
    expect(onHoliday.dueTodayCount).toBe(0);
    vi.setSystemTime(sast(2026, 9, 25, 12));
    expect((await queueOf(t, "lotReview")).dueTodayCount).toBe(1);
    vi.setSystemTime(sast(2026, 9, 26, 0, 0));
    expect((await queueOf(t, "lotReview")).overdueCount).toBe(1);
  });

  it("skips an admin-listed proclaimed holiday", async () => {
    const t = makeContext();
    await seedUsers(t);
    await setSetting(t, "lot_approval_business_days", 1);
    await setSetting(t, "proclaimed_holidays", "2026-11-04");
    await insertLot(t, {
      status: "pending_review",
      submittedAt: sast(2026, 11, 3, 10),
    });
    vi.setSystemTime(sast(2026, 11, 4, 12));
    const onHoliday = await queueOf(t, "lotReview");
    expect(onHoliday.overdueCount).toBe(0);
    expect(onHoliday.dueTodayCount).toBe(0);
    vi.setSystemTime(sast(2026, 11, 5, 12));
    expect((await queueOf(t, "lotReview")).dueTodayCount).toBe(1);
    vi.setSystemTime(sast(2026, 11, 6, 0, 0));
    expect((await queueOf(t, "lotReview")).overdueCount).toBe(1);
  });

  it("counts lots with no submission time separately and leaves them out of the maths", async () => {
    const t = makeContext();
    await seedUsers(t);
    await insertLot(t, { status: "pending_review" });
    await insertLot(t, { status: "pending_review" });
    const row = await queueOf(t, "lotReview");
    expect(row.count).toBe(2);
    expect(row.legacyUntimed).toBe(2);
    expect(row.oldestAt).toBeNull();
    expect(row.overdueCount).toBe(0);
  });

  it("leaves out lots hidden by reports (they sit in lot reports)", async () => {
    const t = makeContext();
    await seedUsers(t);
    await insertLot(t, {
      status: "pending_review",
      submittedAt: CLOCK - 5 * DAY,
      hiddenByFlags: true,
    });
    await insertLot(t, { status: "pending_review", hiddenByFlags: true });
    expect((await queueOf(t, "lotReview")).count).toBe(0);
  });

  it("ignores lots in other states", async () => {
    const t = makeContext();
    await seedUsers(t);
    await insertLot(t, { status: "draft", submittedAt: CLOCK - 5 * DAY });
    await insertLot(t, { status: "approved", submittedAt: CLOCK - 5 * DAY });
    expect((await queueOf(t, "lotReview")).count).toBe(0);
  });

  it("caps on the rows it counted, so legacy lots never push the count past the limit", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      const lot = (submittedAt?: number) =>
        ctx.db.insert("lots", {
          title: "L",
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
          status: "pending_review",
          images: { additional: [] },
          ...(submittedAt !== undefined && { submittedAt }),
        });
      for (let i = 0; i < 400; i++) await lot(CLOCK - i);
      for (let i = 0; i < 200; i++) await lot();
    });
    const row = await queueOf(t, "lotReview");
    // 400 timed lots, then the 100 legacy lots that fit under the 500 limit.
    expect(row.count).toBe(500);
    expect(row.capped).toBe(true);
    expect(row.legacyUntimed).toBe(100);
  });
});

describe("getTodayQueues: draft sales", () => {
  const opensSoon = CLOCK + 6 * 60 * 60 * 1000;

  /**
   * Inserts a draft sale that passes the sale-level publish checks.
   *
   * @param t - Test context
   * @param overrides - Field overrides
   * @returns The sale id
   */
  const insertDraft = (t: Ctx, overrides: Partial<Doc<"auctions">> = {}) =>
    insertSale(t, {
      status: "draft",
      location: "Bloemfontein",
      startTime: opensSoon,
      endTime: opensSoon + DAY,
      ...overrides,
    });

  /**
   * Inserts a lot in a draft sale that passes every lot publish check.
   *
   * @param t - Test context
   * @param auctionId - The sale
   * @param options - Photo count and field overrides
   * @param options.photos - Uploaded photos on the lot
   * @param options.overrides - Field overrides
   * @returns The lot id
   */
  async function insertReadyLot(
    t: Ctx,
    auctionId: Id<"auctions">,
    options: { photos?: number; overrides?: Partial<Doc<"lots">> } = {}
  ) {
    const refs = await t.run(async (ctx) => {
      const ids: string[] = [];
      for (let i = 0; i < (options.photos ?? 1); i++) {
        ids.push(await ctx.storage.store(new Blob([`photo ${String(i)}`])));
      }
      return ids;
    });
    return await insertLot(t, {
      auctionId,
      status: "assigned",
      lotNumber: 1,
      province: "free_state",
      collectionAddress: "ENCRYPTED-COLLECTION-ADDRESS",
      images: { additional: refs },
      ...options.overrides,
    });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(CLOCK);
  });

  it("counts a draft that passes the publish checks, as checked", async () => {
    const t = makeContext();
    await seedUsers(t);
    await setSetting(t, "min_photos_per_lot", 1);
    await insertReadyLot(t, await insertDraft(t));
    // Outside the 24 hours, and already published: neither counts.
    await insertReadyLot(
      t,
      await insertDraft(t, {
        startTime: CLOCK + 3 * DAY,
        endTime: CLOCK + 4 * DAY,
      })
    );
    await insertSale(t, { status: "published", startTime: opensSoon });
    const row = await queueOf(t, "draftSales");
    expect(row.count).toBe(1);
    expect(row.readinessUnchecked).toBe(false);
    expect(row.oldestAt).toBe(opensSoon);
    expect(row.dueTodayCount).toBe(1);
    expect(row.overdueCount).toBe(0);
  });

  it.each([
    ["has no lots", {}, null],
    ["has no location", { location: " " }, {}],
    ["has a close that has passed", { endTime: CLOCK - 1 }, {}],
    ["has a lot short of photos", {}, { photos: 0 }],
    [
      "has a lot with no collection address",
      {},
      { overrides: { collectionAddress: undefined } },
    ],
    ["has a lot hidden by reports", {}, { overrides: { hiddenByFlags: true } }],
  ] as const)(
    "leaves out a draft that %s",
    async (_name, saleOverrides, lot) => {
      const t = makeContext();
      await seedUsers(t);
      await setSetting(t, "min_photos_per_lot", 1);
      const sale = await insertDraft(t, saleOverrides);
      if (lot !== null) await insertReadyLot(t, sale, lot);
      const row = await queueOf(t, "draftSales");
      expect(row.count).toBe(0);
      expect(row.capped).toBe(false);
      expect(row.blocked).toBe(1);
    }
  );

  it("is not all clear when the only draft cannot be published", async () => {
    const t = makeContext();
    await seedUsers(t);
    await insertDraft(t);
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getTodayQueues,
      {}
    );
    expect(result.allClear).toBe(false);
    expect(result.queues[0]).toMatchObject({
      key: "draftSales",
      count: 0,
      blocked: 1,
    });
  });

  it("follows a later change to a lot or to the photo minimum", async () => {
    const t = makeContext();
    await seedUsers(t);
    await setSetting(t, "min_photos_per_lot", 1);
    const lotId = await insertReadyLot(t, await insertDraft(t));
    expect((await queueOf(t, "draftSales")).count).toBe(1);
    await t.run((ctx) => ctx.db.patch("lots", lotId, { hiddenByFlags: true }));
    expect((await queueOf(t, "draftSales")).count).toBe(0);
    await t.run((ctx) => ctx.db.patch("lots", lotId, { hiddenByFlags: false }));
    expect((await queueOf(t, "draftSales")).count).toBe(1);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("settings")
        .withIndex("by_key", (q) => q.eq("key", "min_photos_per_lot"))
        .unique();
      if (row) await ctx.db.patch("settings", row._id, { value: 2 });
    });
    expect((await queueOf(t, "draftSales")).count).toBe(0);
  });

  it("counts drafts it has no budget to check, and says so", async () => {
    const t = makeContext();
    await seedUsers(t);
    await setSetting(t, "min_photos_per_lot", 1);
    // Six blocked drafts (no lots): only five are checked.
    for (let i = 0; i < DRAFT_SALES_CHECKED + 1; i++) {
      await insertDraft(t, { startTime: opensSoon + i });
    }
    const row = await queueOf(t, "draftSales");
    expect(row.count).toBe(1);
    expect(row.readinessUnchecked).toBe(true);
    // The one left unchecked is the furthest from now.
    expect(row.oldestAt).toBe(opensSoon + DRAFT_SALES_CHECKED);
  });

  it("does not call a sale ready when its photos exceed the read budget", async () => {
    const t = makeContext();
    await seedUsers(t);
    await setSetting(t, "min_photos_per_lot", 1);
    const sale = await insertDraft(t);
    await insertReadyLot(t, sale, {
      overrides: {
        images: {
          additional: Array.from(
            { length: DRAFT_PHOTO_BUDGET + 1 },
            (_, i) => `ref-${String(i)}`
          ),
        },
      },
    });
    const row = await queueOf(t, "draftSales");
    expect(row.count).toBe(1);
    expect(row.readinessUnchecked).toBe(true);
  });

  it("counts a draft whose opening time has passed as overdue, but not an abandoned old one", async () => {
    const t = makeContext();
    await seedUsers(t);
    await setSetting(t, "min_photos_per_lot", 1);
    await insertReadyLot(
      t,
      await insertDraft(t, { startTime: CLOCK - 60 * 60 * 1000 })
    );
    await insertReadyLot(
      t,
      await insertDraft(t, { startTime: CLOCK - 60 * DAY })
    );
    const row = await queueOf(t, "draftSales");
    expect(row.count).toBe(1);
    expect(row.overdueCount).toBe(1);
  });
});

describe("getTodayQueues: buyer payments", () => {
  /**
   * Inserts a payment for a new lot.
   *
   * @param t - Test context
   * @param overrides - Field overrides
   */
  async function insertPayment(
    t: Ctx,
    overrides: Partial<Doc<"lotPayments">>
  ): Promise<void> {
    const lotId = await insertLot(t, { status: "sold" });
    await t.run(async (ctx) => {
      await ctx.db.insert("lotPayments", {
        lotId,
        buyerId: BUYER,
        sellerId: SELLER,
        reference: `REF-${String(Math.random())}`,
        bid: 1000,
        premium: 120,
        vat: 18,
        total: 1138,
        depositCredit: 0,
        amountDue: 1138,
        status: "awaiting",
        payBy: CLOCK + DAY,
        createdAt: CLOCK - 5 * DAY,
        updatedAt: CLOCK - 5 * DAY,
        ...overrides,
      });
    });
  }

  it("counts claimed payments and reports the oldest claim time", async () => {
    const t = makeContext();
    await seedUsers(t);
    await insertPayment(t, {
      status: "paid_claimed",
      paidClaimedAt: CLOCK - 3 * DAY,
      updatedAt: CLOCK,
    });
    await insertPayment(t, {
      status: "paid_claimed",
      paidClaimedAt: CLOCK - 5 * 60 * 60 * 1000,
    });
    await insertPayment(t, { status: "awaiting" });
    await insertPayment(t, { status: "confirmed", confirmedAt: CLOCK });
    const row = await queueOf(t, "buyerPayments");
    expect(row.count).toBe(2);
    expect(row.oldestAt).toBe(CLOCK - 3 * DAY);
    expect(row.overdueCount).toBe(0);
  });

  it("lists unpaid payments past their deadline as a separate follow-up row", async () => {
    const t = makeContext();
    await seedUsers(t);
    const lateBy = sast(2026, 12, 1, 17);
    await insertPayment(t, { status: "awaiting", payBy: lateBy });
    // Late from the day after the pay-by day: yesterday counts, today does not.
    const todayStarts = sast(2026, 12, 2, 0);
    await insertPayment(t, { status: "awaiting", payBy: todayStarts - 1 });
    await insertPayment(t, { status: "awaiting", payBy: todayStarts });
    await insertPayment(t, { status: "awaiting", payBy: CLOCK + DAY });
    await insertPayment(t, {
      status: "paid_claimed",
      payBy: CLOCK - DAY,
      paidClaimedAt: CLOCK - 1000,
    });
    const late = await queueOf(t, "latePayments");
    expect(late.count).toBe(2);
    expect(late.overdueCount).toBe(2);
    expect(late.oldestAt).toBe(lateBy);
    expect(late.oldestDueAt).toBe(lateBy);
    expect((await queueOf(t, "buyerPayments")).count).toBe(1);
  });
});

describe("getTodayQueues: seller payouts", () => {
  /**
   * Inserts a payout for a new lot.
   *
   * @param t - Test context
   * @param overrides - Field overrides
   */
  async function insertPayout(
    t: Ctx,
    overrides: Partial<Doc<"sellerPayouts">>
  ): Promise<void> {
    const lotId = await insertLot(t, { status: "sold" });
    await t.run(async (ctx) => {
      const paymentId = await ctx.db.insert("lotPayments", {
        lotId,
        buyerId: BUYER,
        sellerId: SELLER,
        reference: `REF-${String(Math.random())}`,
        bid: 1000,
        premium: 120,
        vat: 18,
        total: 1138,
        depositCredit: 0,
        amountDue: 1138,
        status: "confirmed",
        payBy: CLOCK,
        createdAt: CLOCK - 9 * DAY,
        updatedAt: CLOCK - 9 * DAY,
      });
      await ctx.db.insert("sellerPayouts", {
        lotId,
        paymentId,
        sellerId: SELLER,
        salePrice: 1000,
        commission: 80,
        vatRatePct: 15,
        vat: 12,
        payout: 908,
        status: "pending",
        confirmedAt: CLOCK - 8 * DAY,
        dueAt: CLOCK,
        createdAt: CLOCK - 8 * DAY,
        updatedAt: CLOCK - 8 * DAY,
        ...overrides,
      });
    });
  }

  it("shows payouts due today or overdue, by the SAST day, and hides later or paid ones", async () => {
    const t = makeContext();
    await seedUsers(t);
    const overdue = sast(2026, 12, 1, 23, 59, 59, 999);
    await insertPayout(t, { dueAt: overdue, confirmedAt: sast(2026, 11, 24) });
    await insertPayout(t, { dueAt: sast(2026, 12, 2, 23, 59) });
    await insertPayout(t, { dueAt: sast(2026, 12, 2, 0, 0) });
    await insertPayout(t, { dueAt: sast(2026, 12, 3, 0, 0) });
    await insertPayout(t, { dueAt: sast(2026, 11, 20), status: "paid" });
    const row = await queueOf(t, "sellerPayouts");
    expect(row.count).toBe(3);
    expect(row.overdueCount).toBe(1);
    expect(row.dueTodayCount).toBe(2);
    expect(row.oldestDueAt).toBe(overdue);
    expect(row.oldestAt).toBe(sast(2026, 11, 24));
  });

  it("turns overdue at SAST midnight", async () => {
    const t = makeContext();
    await seedUsers(t);
    await insertPayout(t, { dueAt: sast(2026, 12, 2, 18) });
    vi.setSystemTime(sast(2026, 12, 2, 23, 59, 59, 999));
    const before = await queueOf(t, "sellerPayouts");
    expect([before.overdueCount, before.dueTodayCount]).toEqual([0, 1]);
    vi.setSystemTime(sast(2026, 12, 3, 0, 0));
    const after = await queueOf(t, "sellerPayouts");
    expect([after.overdueCount, after.dueTodayCount]).toEqual([1, 0]);
  });
});

describe("getTodayQueues: deposits, documents, reports and support", () => {
  it("marks a filtered seller bio scan capped instead of all clear", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 502; i++) {
        await ctx.db.insert("profiles", {
          userId: `bio_${String(i)}`,
          role: "seller",
          isVerified: true,
          bioStatus: "pending",
          bioSubmittedAt: CLOCK + i,
          ...(i === 501 ? { bioPending: "An edit" } : {}),
          createdAt: CLOCK,
          updatedAt: CLOCK,
        });
      }
    });
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getTodayQueues,
      {}
    );
    expect(result.queues.find((q) => q.key === "sellerBios")).toMatchObject({
      count: 0,
      capped: true,
    });
    expect(result.allClear).toBe(false);
  });
  it("keeps timed deposit ages visible when legacy claims fill the queue", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++) {
        await ctx.db.insert("registrationDeposits", {
          userId: `legacy_${String(i)}`,
          reference: `legacy_${String(i)}`,
          amount: 1,
          status: "paid_claimed",
          createdAt: CLOCK,
          updatedAt: CLOCK,
        });
      }
      await ctx.db.insert("registrationDeposits", {
        userId: "timed",
        reference: "timed",
        amount: 1,
        status: "paid_claimed",
        paidClaimedAt: CLOCK - DAY,
        createdAt: CLOCK - DAY,
        updatedAt: CLOCK,
      });
    });
    const row = await queueOf(t, "depositClaims");
    expect(row.oldestAt).toBe(CLOCK - DAY);
    expect(row.capped).toBe(true);
    expect(row.legacyUntimed).toBe(499);
  });

  it("does not report all clear when a capped document scan finds only drafts", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["x"]));
      for (let i = 0; i < 502; i++) {
        await ctx.db.insert("registrationDocuments", {
          userId: i === 501 ? "submitted" : "draft",
          kind: "id_front",
          storageId,
          fileName: "x",
          fileSize: 1,
          status: "pending",
          uploadedAt: CLOCK + i,
        });
      }
      await ctx.db.insert("profiles", {
        userId: "submitted",
        role: "buyer",
        isVerified: false,
        idType: "sa_id",
        registrationSubmittedAt: CLOCK,
        createdAt: CLOCK,
        updatedAt: CLOCK,
      });
    });
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getTodayQueues,
      {}
    );
    expect(result.queues.find((q) => q.key === "buyerDocuments")).toMatchObject(
      { count: 0, capped: true }
    );
    expect(result.allClear).toBe(false);
  });
  it("keeps deposit claims and refund requests in separate rows", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      const base = {
        amount: 5000,
        createdAt: CLOCK - 5 * DAY,
      } as const;
      await ctx.db.insert("registrationDeposits", {
        ...base,
        userId: "u1",
        reference: "DEP-1",
        status: "paid_claimed",
        paidClaimedAt: CLOCK - 2 * DAY,
        updatedAt: CLOCK - 2 * DAY,
      });
      await ctx.db.insert("registrationDeposits", {
        ...base,
        userId: "u2",
        reference: "DEP-2",
        status: "refund_requested",
        refundRequestedAt: CLOCK - 4 * 60 * 60 * 1000,
        updatedAt: CLOCK - 4 * 60 * 60 * 1000,
      });
      await ctx.db.insert("registrationDeposits", {
        ...base,
        userId: "u3",
        reference: "DEP-3",
        status: "awaiting",
        updatedAt: CLOCK,
      });
      await ctx.db.insert("registrationDeposits", {
        ...base,
        userId: "u4",
        reference: "DEP-4",
        status: "received",
        updatedAt: CLOCK,
      });
    });
    // A claim touched later keeps its claim time as its age.
    await t.run(async (ctx) => {
      await ctx.db.insert("registrationDeposits", {
        amount: 5000,
        createdAt: CLOCK - 9 * DAY,
        userId: "u5",
        reference: "DEP-5",
        status: "paid_claimed",
        paidClaimedAt: CLOCK - 6 * DAY,
        updatedAt: CLOCK - 60_000,
      });
    });
    const claims = await queueOf(t, "depositClaims");
    expect(claims.count).toBe(2);
    expect(claims.oldestAt).toBe(CLOCK - 6 * DAY);
    const refunds = await queueOf(t, "depositRefunds");
    expect(refunds.count).toBe(1);
    expect(refunds.oldestAt).toBe(CLOCK - 4 * 60 * 60 * 1000);
  });

  it("counts a registration once however many of its documents are pending", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      const submit = async (userId: string, submitted: boolean) => {
        await ctx.db.insert("profiles", {
          userId,
          role: "buyer",
          isVerified: false,
          idType: "sa_id",
          ...(submitted && { registrationSubmittedAt: CLOCK - DAY }),
          createdAt: CLOCK,
          updatedAt: CLOCK,
        });
      };
      await submit("reg_one", true);
      await submit("reg_two", true);
      await submit("reg_draft", false);
      const storageId = await ctx.storage.store(new Blob(["x"]));
      const doc = (userId: string, kind: "id_front" | "id_back", at: number) =>
        ctx.db.insert("registrationDocuments", {
          userId,
          kind,
          storageId,
          fileName: "scan.jpg",
          fileSize: 1,
          status: "pending",
          uploadedAt: at,
        });
      await doc("reg_one", "id_front", CLOCK - 3 * DAY);
      await doc("reg_one", "id_back", CLOCK - 2 * DAY);
      await doc("reg_two", "id_front", CLOCK - 60_000);
      // A half-finished registration opens no admin task.
      await doc("reg_draft", "id_front", CLOCK - 10 * DAY);
    });
    const row = await queueOf(t, "buyerDocuments");
    expect(row.count).toBe(2);
    expect(row.oldestAt).toBe(CLOCK - 3 * DAY);
  });

  it("caps buyer documents on the documents read and counts the registrations in them", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["x"]));
      const kinds = [
        "id_front",
        "id_back",
        "passport_photo",
        "proof_of_address",
      ] as const;
      // 126 registrations with four pending documents each: 504 documents.
      for (let u = 0; u < 126; u++) {
        const userId = `reg_${String(u)}`;
        await ctx.db.insert("profiles", {
          userId,
          role: "buyer",
          isVerified: false,
          idType: "sa_id",
          registrationSubmittedAt: CLOCK - DAY,
          createdAt: CLOCK,
          updatedAt: CLOCK,
        });
        for (const kind of kinds) {
          await ctx.db.insert("registrationDocuments", {
            userId,
            kind,
            storageId,
            fileName: "scan.jpg",
            fileSize: 1,
            status: "pending",
            uploadedAt: CLOCK - 1000 - u,
          });
        }
      }
    });
    const row = await queueOf(t, "buyerDocuments");
    expect(row.capped).toBe(true);
    // 500 documents cover 125 whole registrations: the count is a floor.
    expect(row.count).toBe(125);
  });

  it("counts pending About edits, lot reports and seller reports", async () => {
    const t = makeContext();
    await seedUsers(t);
    const lotId = await insertLot(t, { status: "assigned" });
    await t.run(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: "bio_seller",
        role: "seller",
        isVerified: true,
        bioStatus: "pending",
        bioPending: "New text",
        bioSubmittedAt: CLOCK - 2 * DAY,
        createdAt: CLOCK,
        updatedAt: CLOCK,
      });
      await ctx.db.insert("profiles", {
        userId: "bio_done",
        role: "seller",
        isVerified: true,
        bioStatus: "approved",
        createdAt: CLOCK,
        updatedAt: CLOCK,
      });
      // Two reports on one lot count twice.
      for (const [reporter, at] of [
        ["r1", CLOCK - 6 * 60 * 60 * 1000],
        ["r2", CLOCK - 60_000],
      ] as const) {
        await ctx.db.insert("lotFlags", {
          lotId,
          reporterId: reporter,
          reason: "misleading",
          status: "pending",
          createdAt: at,
        });
      }
      await ctx.db.insert("lotFlags", {
        lotId,
        reporterId: "r3",
        reason: "other",
        status: "dismissed",
        createdAt: CLOCK,
      });
      await ctx.db.insert("profileFlags", {
        reportedUserId: SELLER,
        reporterId: "r1",
        reason: "other",
        status: "pending",
        createdAt: CLOCK - 3 * DAY,
      });
    });
    const bios = await queueOf(t, "sellerBios");
    expect([bios.count, bios.oldestAt]).toEqual([1, CLOCK - 2 * DAY]);
    const lotReports = await queueOf(t, "lotReports");
    expect([lotReports.count, lotReports.oldestAt]).toEqual([
      2,
      CLOCK - 6 * 60 * 60 * 1000,
    ]);
    const sellerReports = await queueOf(t, "sellerReports");
    expect([sellerReports.count, sellerReports.oldestAt]).toEqual([
      1,
      CLOCK - 3 * DAY,
    ]);
  });

  it("counts open support tickets and unhandled transport quotes", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      for (const [status, at] of [
        ["open", CLOCK - 2 * DAY],
        ["open", CLOCK - 1000],
        ["closed", CLOCK - 9 * DAY],
        ["resolved", CLOCK - 9 * DAY],
      ] as const) {
        await ctx.db.insert("supportTickets", {
          userId: BUYER,
          subject: "s",
          message: "m",
          status,
          createdAt: at,
          updatedAt: at,
        });
      }
      for (const [status, at] of [
        ["new", CLOCK - 3 * 60 * 60 * 1000],
        ["handled", CLOCK - 9 * DAY],
      ] as const) {
        await ctx.db.insert("transportQuoteRequests", {
          pickup: "Bloemfontein",
          deliveryTown: "Pretoria",
          deliveryProvince: "gauteng",
          name: "N",
          phone: "+27825550147",
          status,
          createdAt: at,
        });
      }
    });
    const support = await queueOf(t, "supportTickets");
    expect([support.count, support.oldestAt]).toEqual([2, CLOCK - 2 * DAY]);
    const transport = await queueOf(t, "transportQuotes");
    expect([transport.count, transport.oldestAt]).toEqual([
      1,
      CLOCK - 3 * 60 * 60 * 1000,
    ]);
  });

  it("caps a count at 500 and says so", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i++) {
        await ctx.db.insert("supportTickets", {
          userId: BUYER,
          subject: "s",
          message: "m",
          status: "open",
          createdAt: CLOCK - i,
          updatedAt: CLOCK,
        });
      }
    });
    const row = await queueOf(t, "supportTickets");
    expect(row.count).toBe(500);
    expect(row.capped).toBe(true);
  });
});

describe("getTodayQueues: order", () => {
  it("puts overdue work first, then due today, then the rest", async () => {
    const t = makeContext();
    await seedUsers(t);
    // Overdue lot review.
    await insertLot(t, {
      status: "pending_review",
      submittedAt: sast(2026, 11, 27, 11),
    });
    // A payout due today.
    const lotId = await insertLot(t, { status: "sold" });
    await t.run(async (ctx) => {
      const paymentId = await ctx.db.insert("lotPayments", {
        lotId,
        buyerId: BUYER,
        sellerId: SELLER,
        reference: "R",
        bid: 1,
        premium: 0,
        vat: 0,
        total: 1,
        depositCredit: 0,
        amountDue: 1,
        status: "confirmed",
        payBy: CLOCK,
        createdAt: CLOCK,
        updatedAt: CLOCK,
      });
      await ctx.db.insert("sellerPayouts", {
        lotId,
        paymentId,
        sellerId: SELLER,
        salePrice: 1,
        commission: 0,
        vatRatePct: 15,
        vat: 0,
        payout: 1,
        status: "pending",
        confirmedAt: CLOCK - 7 * DAY,
        dueAt: sast(2026, 12, 2, 17),
        createdAt: CLOCK,
        updatedAt: CLOCK,
      });
      // A support ticket, with no deadline.
      await ctx.db.insert("supportTickets", {
        userId: BUYER,
        subject: "s",
        message: "m",
        status: "open",
        createdAt: CLOCK - 1000,
        updatedAt: CLOCK,
      });
    });
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getTodayQueues,
      {}
    );
    const nonEmpty = result.queues.filter((q) => q.count > 0).map((q) => q.key);
    expect(nonEmpty).toEqual(["lotReview", "sellerPayouts", "supportTickets"]);
    // Known zeros come last.
    expect(result.queues.slice(3).every((q) => q.count === 0)).toBe(true);
  });
});

describe("getLiveNow", () => {
  /**
   * Inserts a lot open for bidding in a sale.
   *
   * @param t - Test context
   * @param auctionId - The sale
   * @param overrides - Field overrides
   * @returns The lot id
   */
  const openLot = (
    t: Ctx,
    auctionId: Id<"auctions">,
    overrides: Partial<Doc<"lots">> = {}
  ) => insertLot(t, { status: "assigned", auctionId, ...overrides });

  it("finds the open sale beyond four expired sales", async () => {
    const t = makeContext();
    await seedUsers(t);
    for (let i = 0; i < 4; i++) {
      const sale = await insertSale(t, { endTime: CLOCK - 10000 + i });
      await openLot(t, sale);
    }
    const active = await insertSale(t, { endTime: CLOCK - 1000 });
    await openLot(t, active, { extendedEndTime: CLOCK + 1000 });
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(live.closingSoon.map((row) => row.auctionId)).toContain(active);
  });

  it("keeps repeated soft closes open beyond one hour", async () => {
    const t = makeContext();
    await seedUsers(t);
    const active = await insertSale(t, { endTime: CLOCK - 2 * 60 * 60 * 1000 });
    await openLot(t, active, { extendedEndTime: CLOCK + 1000 });
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(live.closingSoon.map((row) => row.auctionId)).toContain(active);
  });

  it("flags an unscanned lot that may close earlier before scheduled end", async () => {
    const t = makeContext();
    await seedUsers(t);
    const sale = await insertSale(t, { endTime: CLOCK + 1000 });
    for (let i = 0; i < 50; i++)
      await openLot(t, sale, { extendedEndTime: CLOCK + DAY });
    await openLot(t, sale);
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(live.salesCapped).toBe(true);
    expect(live.closingSoon).toContainEqual(
      expect.objectContaining({ auctionId: sale, closeUncertain: true })
    );
  });

  it("ranks confirmed open sales ahead of sales with unknown closes", async () => {
    const t = makeContext();
    await seedUsers(t);
    for (let i = 0; i < 2; i++) {
      const sale = await insertSale(t, { endTime: CLOCK - 1000 + i });
      for (let j = 0; j < 51; j++) await openLot(t, sale);
    }
    const confirmed = await insertSale(t, { endTime: CLOCK + 1000 });
    await openLot(t, confirmed);
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(live.closingSoon[0]?.auctionId).toBe(confirmed);
    expect(live.salesCapped).toBe(true);
  });

  it("returns the next sale opening so the screen can refresh", async () => {
    const t = makeContext();
    await seedUsers(t);
    await insertSale(t, { startTime: CLOCK + 2000, endTime: CLOCK + DAY });
    const nextSale = await insertSale(t, {
      startTime: CLOCK + 1000,
      endTime: CLOCK + DAY,
    });
    await openLot(t, nextSale);
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(live.nextOpeningAt).toBe(CLOCK + 1000);
    vi.setSystemTime(CLOCK + 1000);
    const opened = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {
      tick: CLOCK + 1000,
    });
    expect(opened.nextOpeningAt).toBe(CLOCK + 2000);
    expect(opened.closingSoon.map((row) => row.auctionId)).toContain(nextSale);
  });

  it("does not let upcoming sales hide an open sale", async () => {
    const t = makeContext();
    await seedUsers(t);
    for (let i = 0; i < 4; i++)
      await insertSale(t, {
        startTime: CLOCK + 1000,
        endTime: CLOCK + 2000 + i,
      });
    const sale = await insertSale(t, { endTime: CLOCK + DAY });
    await openLot(t, sale);
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(live.closingSoon.map((row) => row.auctionId)).toContain(sale);
  });

  it("reports when the candidate sale limit makes the selection incomplete", async () => {
    const t = makeContext();
    await seedUsers(t);
    for (let i = 0; i < 101; i++) {
      const sale = await insertSale(t, { endTime: CLOCK + DAY + i });
      if (i === 0) await openLot(t, sale);
    }
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(live.salesCapped).toBe(true);
  });

  it("keeps a capped sale visible when an unscanned lot may be extended", async () => {
    const t = makeContext();
    await seedUsers(t);
    const sale = await insertSale(t, { endTime: CLOCK - 1000 });
    for (let i = 0; i < 50; i++) await openLot(t, sale);
    await openLot(t, sale, { extendedEndTime: CLOCK + 1000 });
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(live.closingSoon).toContainEqual(
      expect.objectContaining({
        auctionId: sale,
        openLots: 0,
        openLotsCapped: true,
        closeUncertain: true,
        closesAt: null,
      })
    );
  });

  it("is empty on an empty database", async () => {
    const t = makeContext();
    await seedUsers(t);
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(live).toEqual({ closingSoon: [] });
    const bids = await as(t, ADMIN).query(api.admin.dashboard.getBidsToday, {});
    expect(bids).toEqual({
      bidsToday: { count: 0, capped: false },
      topLots: [],
    });
  });

  it("does not read bids (they are in getBidsToday)", async () => {
    const t = makeContext();
    await seedUsers(t);
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(Object.keys(live)).toEqual(["closingSoon"]);
  });

  it("reads at most 50 lots of a sale and says so", async () => {
    const t = makeContext();
    await seedUsers(t);
    const sale = await insertSale(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 51; i++) {
        await ctx.db.insert("lots", {
          title: "L",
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
          status: "assigned",
          auctionId: sale,
          images: { additional: [] },
        });
      }
    });
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(live.closingSoon[0]).toMatchObject({
      openLots: 50,
      openLotsCapped: true,
    });
  });

  it("returns the two sales closing soonest with open-lot counts and the effective close", async () => {
    const t = makeContext();
    await seedUsers(t);
    const hour = 60 * 60 * 1000;
    const later = await insertSale(t, {
      title: "Later sale",
      endTime: CLOCK + 5 * hour,
    });
    const soon = await insertSale(t, {
      title: "Soon sale",
      endTime: CLOCK + 2 * hour,
    });
    const middle = await insertSale(t, {
      title: "Middle sale",
      endTime: CLOCK + 3 * hour,
    });
    await openLot(t, later);
    await openLot(t, soon);
    await openLot(t, soon);
    // Sold and unassigned lots are not open.
    await insertLot(t, { status: "sold", auctionId: soon });
    await openLot(t, middle);
    // A soft-closed lot still bidding after the sale's end keeps the sale open.
    const ended = await insertSale(t, {
      title: "Soft close sale",
      endTime: CLOCK - 60_000,
    });
    const extendedTo = CLOCK + 90_000;
    await openLot(t, ended, { extendedEndTime: extendedTo });
    await openLot(t, ended);
    // A sale that has not opened yet is not live.
    await insertSale(t, {
      title: "Upcoming",
      startTime: CLOCK + DAY,
      endTime: CLOCK + 2 * DAY,
    });
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    expect(live.closingSoon).toEqual([
      {
        auctionId: ended,
        title: "Soft close sale",
        openLots: 1,
        openLotsCapped: false,
        closesAt: extendedTo,
      },
      {
        auctionId: soon,
        title: "Soon sale",
        openLots: 2,
        openLotsCapped: false,
        closesAt: CLOCK + 2 * hour,
      },
    ]);
  });

  it("uses a lot's extended close for a sale that is still before its end", async () => {
    const t = makeContext();
    await seedUsers(t);
    const hour = 60 * 60 * 1000;
    const sale = await insertSale(t, { endTime: CLOCK + 2 * hour });
    await openLot(t, sale);
    await openLot(t, sale, { extendedEndTime: CLOCK + 3 * hour });
    const live = await as(t, ADMIN).query(api.admin.dashboard.getLiveNow, {});
    // The next close is the sale's own end, not the later extension.
    expect(live.closingSoon[0]?.closesAt).toBe(CLOCK + 2 * hour);
    expect(live.closingSoon[0]?.openLots).toBe(2);
  });

  it("counts bids from the start of the SAST day and ignores voided bids", async () => {
    const t = makeContext();
    await seedUsers(t);
    const sale = await insertSale(t);
    const lotId = await openLot(t, sale);
    const insertBid = (timestamp: number, status?: "valid" | "voided") =>
      t.run(async (ctx) => {
        await ctx.db.insert("bids", {
          lotId,
          bidderId: BUYER,
          amount: 1000,
          timestamp,
          ...(status && { status }),
        });
      });
    // 23:59:59.999 SAST yesterday is yesterday; 00:00 SAST is today.
    await insertBid(sast(2026, 12, 1, 23, 59, 59, 999));
    await insertBid(sast(2026, 12, 2, 0, 0));
    await insertBid(sast(2026, 12, 2, 9));
    await insertBid(sast(2026, 12, 2, 10), "valid");
    await insertBid(sast(2026, 12, 2, 11), "voided");
    const live = await as(t, ADMIN).query(api.admin.dashboard.getBidsToday, {});
    expect(live.bidsToday).toEqual({ count: 3, capped: false });
  });

  it("returns the two open lots with the most bids today, with title and thumbnail only", async () => {
    const t = makeContext();
    await seedUsers(t);
    const sale = await insertSale(t);
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["x"])));
    const most = await openLot(t, sale, {
      title: "JD 8370RT",
      images: { front: storageId, additional: [] },
    });
    const second = await openLot(t, sale, { title: "JD 8335R" });
    const third = await openLot(t, sale, { title: "Third lot" });
    // The busiest lot is closed, so it is not an open lot.
    const closed = await insertLot(t, {
      status: "sold",
      auctionId: sale,
      title: "Closed busiest",
    });
    await t.run(async (ctx) => {
      const bid = async (lotId: Id<"lots">, n: number) => {
        for (let i = 0; i < n; i++) {
          await ctx.db.insert("bids", {
            lotId,
            bidderId: BUYER,
            amount: 1000 + i,
            timestamp: sast(2026, 12, 2, 8, i),
          });
        }
      };
      await bid(closed, 20);
      await bid(most, 8);
      await bid(second, 5);
      await bid(third, 2);
    });
    const live = await as(t, ADMIN).query(api.admin.dashboard.getBidsToday, {});
    expect(live.bidsToday.count).toBe(35);
    expect(live.topLots).toHaveLength(2);
    expect(live.topLots[0]).toMatchObject({
      lotId: most,
      title: "JD 8370RT",
      bidsToday: 8,
    });
    expect(live.topLots[0]?.thumbnail).toEqual(expect.any(String));
    expect(live.topLots[1]).toMatchObject({
      lotId: second,
      title: "JD 8335R",
      bidsToday: 5,
      thumbnail: null,
    });
    const text = JSON.stringify(live);
    expect(text).not.toContain(BUYER);
    expect(text).not.toContain(SELLER);
  });

  it("caps the bid read and says so", async () => {
    const t = makeContext();
    await seedUsers(t);
    const sale = await insertSale(t);
    const lotId = await openLot(t, sale);
    await t.run(async (ctx) => {
      for (let i = 0; i < 2001; i++) {
        await ctx.db.insert("bids", {
          lotId,
          bidderId: BUYER,
          amount: 1000 + i,
          timestamp: sast(2026, 12, 2, 8),
        });
      }
    });
    const live = await as(t, ADMIN).query(api.admin.dashboard.getBidsToday, {});
    expect(live.bidsToday).toEqual({ count: 2000, capped: true });
  });

  it("ranks the newest bids once the read is cut off", async () => {
    const t = makeContext();
    await seedUsers(t);
    const sale = await insertSale(t);
    const oldLot = await openLot(t, sale, { title: "Early lot" });
    const newLot = await openLot(t, sale, { title: "Late lot" });
    await t.run(async (ctx) => {
      // 1,000 early bids on one lot, then 1,001 later bids on another: the
      // 2,000 newest are 1,001 late and 999 early bids.
      for (let i = 0; i < 1000; i++) {
        await ctx.db.insert("bids", {
          lotId: oldLot,
          bidderId: BUYER,
          amount: 1000 + i,
          timestamp: sast(2026, 12, 2, 1),
        });
      }
      for (let i = 0; i < 1001; i++) {
        await ctx.db.insert("bids", {
          lotId: newLot,
          bidderId: BUYER,
          amount: 1000 + i,
          timestamp: sast(2026, 12, 2, 9),
        });
      }
    });
    const live = await as(t, ADMIN).query(api.admin.dashboard.getBidsToday, {});
    expect(live.bidsToday.capped).toBe(true);
    expect(live.topLots[0]).toMatchObject({ lotId: newLot, bidsToday: 1001 });
    expect(live.topLots[1]).toMatchObject({ lotId: oldLot, bidsToday: 999 });
  });
});

describe("getBusinessComparison", () => {
  it("marks fees unavailable when a lot has more ledger rows than the limit", async () => {
    const t = makeContext();
    await seedUsers(t);
    const lotId = await insertLot(t, { status: "sold", settledAt: CLOCK });
    await t.run(async (ctx) => {
      for (let i = 0; i < 22; i++)
        await ctx.db.insert("lotFees", {
          lotId,
          feeName: `fee ${String(i)}`,
          appliedTo: i % 2 === 0 ? "buyer" : "seller",
          feeType: "fixed",
          rate: 1,
          salePrice: 1000,
          calculatedAmount: 1,
          createdAt: CLOCK,
        });
    });
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    expect(result.fees).toEqual({ available: false });
  });

  it("describes unsold lots as still unsold after relisting", async () => {
    const t = makeContext();
    await seedUsers(t);
    const lotId = await insertLot(t, {
      status: "unsold",
      settledAt: sast(2026, 11, 1),
    });
    const before = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    expect(before.sales.previous.lotsStillUnsold).toBe(1);
    await t.run(async (ctx) =>
      ctx.db.patch("lots", lotId, { status: "approved" })
    );
    const after = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    expect(after.sales.previous.lotsStillUnsold).toBe(0);
  });
  it("is all zero on an empty database, with registrations unavailable", async () => {
    const t = makeContext();
    await seedUsers(t);
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    expect(result.period).toEqual({
      current: { from: sast(2026, 12, 1), to: CLOCK },
      previous: { from: sast(2026, 11, 1), to: sast(2026, 11, 2, 12) },
    });
    expect(result.sales.current).toEqual({
      soldValue: 0,
      lotsSold: 0,
      lotsStillUnsold: 0,
      capped: false,
    });
    expect(result.sales.previous.lotsSold).toBe(0);
    expect(result.fees).toMatchObject({ available: true });
    expect(result.registrations).toEqual({ current: null, previous: null });
  });

  /**
   * Inserts profiles cleared to bid at the given times.
   *
   * @param t - Test context
   * @param times - `registrationClearedAt` values
   */
  async function insertCleared(t: Ctx, times: readonly number[]) {
    await t.run(async (ctx) => {
      for (const [index, at] of times.entries()) {
        await ctx.db.insert("profiles", {
          userId: `cleared_${String(index)}`,
          role: "buyer",
          isVerified: true,
          registrationClearedAt: at,
          createdAt: at,
          updatedAt: at,
        });
      }
    });
  }

  it("counts first-time registrations in both periods once both are recorded", async () => {
    const t = makeContext();
    await seedUsers(t);
    await setSetting(t, "registration_tracking_since", sast(2026, 10, 15));
    await insertCleared(t, [
      0, // cleared before records began
      sast(2026, 10, 30),
      sast(2026, 11, 1),
      sast(2026, 11, 2, 11),
      sast(2026, 11, 2, 12), // at last month's cutoff: excluded
      sast(2026, 11, 20),
      sast(2026, 12, 1),
    ]);
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    expect(result.registrations).toEqual({
      current: { count: 1, capped: false },
      previous: { count: 2, capped: false },
    });
  });

  it("leaves a period unavailable when recording began inside it", async () => {
    const t = makeContext();
    await seedUsers(t);
    await setSetting(t, "registration_tracking_since", sast(2026, 11, 15));
    await insertCleared(t, [sast(2026, 11, 1), sast(2026, 12, 1)]);
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    expect(result.registrations).toEqual({
      current: { count: 1, capped: false },
      previous: null,
    });
  });

  it("reports a capped registration count as a floor", async () => {
    const t = makeContext();
    await seedUsers(t);
    await setSetting(t, "registration_tracking_since", 1);
    await insertCleared(
      t,
      Array.from({ length: 501 }, (_, i) => sast(2026, 12, 1) + i)
    );
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    expect(result.registrations.current).toEqual({ count: 500, capped: true });
  });

  /**
   * Settles a lot with its fee, payment and payout rows.
   *
   * @param t - Test context
   * @param args - What to write
   * @param args.settledAt - Final settlement time
   * @param args.price - Hammer price
   * @param args.premium - Stored buyer fee amount
   * @param args.commission - Stored seller fee amount
   * @param args.premiumVat - Stored VAT on the premium (omit for no payment row)
   * @param args.commissionVat - Stored VAT on the commission (omit for no payout row)
   */
  async function settleSold(
    t: Ctx,
    args: {
      settledAt: number;
      price: number;
      premium: number;
      commission: number;
      premiumVat?: number;
      commissionVat?: number;
    }
  ): Promise<void> {
    const lotId = await insertLot(t, {
      status: "sold",
      currentPrice: args.price,
      settledAt: args.settledAt,
    });
    await t.run(async (ctx) => {
      const fee = (appliedTo: "buyer" | "seller", amount: number) =>
        ctx.db.insert("lotFees", {
          lotId,
          feeName: appliedTo === "buyer" ? "Buyer premium" : "Commission",
          appliedTo,
          feeType: "percentage",
          rate: amount / args.price,
          salePrice: args.price,
          calculatedAmount: amount,
          createdAt: args.settledAt,
        });
      await fee("buyer", args.premium);
      await fee("seller", args.commission);
      let paymentId: Id<"lotPayments"> | undefined;
      if (args.premiumVat !== undefined) {
        paymentId = await ctx.db.insert("lotPayments", {
          lotId,
          buyerId: BUYER,
          sellerId: SELLER,
          reference: `REF-${String(Math.random())}`,
          bid: args.price,
          premium: args.premium,
          vat: args.premiumVat,
          total: args.price + args.premium + args.premiumVat,
          depositCredit: 0,
          amountDue: args.price,
          status: "confirmed",
          payBy: args.settledAt,
          createdAt: args.settledAt,
          updatedAt: args.settledAt,
        });
      }
      if (args.commissionVat !== undefined && paymentId !== undefined) {
        await ctx.db.insert("sellerPayouts", {
          lotId,
          paymentId,
          sellerId: SELLER,
          salePrice: args.price,
          commission: args.commission,
          vatRatePct: 15,
          vat: args.commissionVat,
          payout: args.price - args.commission - args.commissionVat,
          status: "pending",
          confirmedAt: args.settledAt,
          dueAt: args.settledAt + 7 * DAY,
          createdAt: args.settledAt,
          updatedAt: args.settledAt,
        });
      }
    });
  }

  it("compares month to date with the same SAST cutoff last month", async () => {
    const t = makeContext();
    await seedUsers(t);
    // This month: two sold lots (one at the exact cutoff), one unsold.
    await settleSold(t, {
      settledAt: sast(2026, 12, 1, 9),
      price: 400_000,
      premium: 48_000,
      commission: 32_000,
      premiumVat: 7_200,
      commissionVat: 4_800,
    });
    await settleSold(t, {
      settledAt: CLOCK,
      price: 110_000,
      premium: 13_200,
      commission: 8_800,
      premiumVat: 1_980,
      commissionVat: 1_320,
    });
    await insertLot(t, { status: "unsold", settledAt: sast(2026, 12, 2, 8) });
    // Last month, up to the same cutoff.
    await settleSold(t, {
      settledAt: sast(2026, 11, 1, 8),
      price: 410_000,
      premium: 49_200,
      commission: 32_800,
      premiumVat: 7_380,
      commissionVat: 4_920,
    });
    await insertLot(t, { status: "unsold", settledAt: sast(2026, 11, 2, 12) });
    await insertLot(t, {
      status: "unsold",
      settledAt: sast(2026, 11, 2, 12, 0, 0, 1),
    });
    // Last month, after the cutoff.
    await settleSold(t, {
      settledAt: sast(2026, 11, 20),
      price: 777_777,
      premium: 1,
      commission: 1,
    });
    // Under consideration is not a final outcome.
    await insertLot(t, {
      status: "under_consideration",
      settledAt: sast(2026, 12, 1, 12),
    });

    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    expect(result.sales.current).toEqual({
      soldValue: 510_000,
      lotsSold: 2,
      lotsStillUnsold: 1,
      capped: false,
    });
    expect(result.sales.previous).toEqual({
      soldValue: 410_000,
      lotsSold: 1,
      lotsStillUnsold: 1,
      capped: false,
    });
    if (!result.fees.available) throw new Error("fees should be available");
    // Stored fee rows, VAT shown apart, none of it on the bid.
    expect(result.fees.current).toEqual({
      buyerFees: 61_200,
      sellerFees: 40_800,
      total: 102_000,
      vatOnBuyerFees: 9_180,
      vatOnSellerFees: 6_120,
      lotsMissingFees: 0,
      lotsMissingBuyerVat: 0,
      lotsMissingSellerVat: 0,
    });
    expect(result.fees.previous.total).toBe(82_000);
  });

  it("accepts a tick so the screen can move the last-month cutoff", async () => {
    const t = makeContext();
    await seedUsers(t);
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      { tick: 1 }
    );
    expect(result.period.current.to).toBe(CLOCK);
  });

  it("picks up a lot settled after the first read once the clock has moved on", async () => {
    const t = makeContext();
    await seedUsers(t);
    const first = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    expect(first.sales.current.lotsSold).toBe(0);
    // A lot settles two hours later; the screen reads again with a new tick.
    const later = CLOCK + 2 * 60 * 60 * 1000;
    await settleSold(t, {
      settledAt: CLOCK + 60 * 60 * 1000,
      price: 50_000,
      premium: 6_000,
      commission: 4_000,
      premiumVat: 900,
      commissionVat: 600,
    });
    vi.setSystemTime(later);
    const second = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      { tick: 2 }
    );
    expect(second.period.current.to).toBe(later);
    expect(second.sales.current).toMatchObject({
      lotsSold: 1,
      soldValue: 50_000,
    });
  });

  it("uses the stored fee rows, never today's percentages", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("platformFees", {
        name: "Buyer Premium",
        feeType: "percentage",
        value: 0.5,
        appliesTo: "buyer",
        isActive: true,
        visibleToBuyer: true,
        visibleToSeller: false,
        sortOrder: 1,
        createdAt: CLOCK,
        updatedAt: CLOCK,
      });
    });
    await setSetting(t, "buyer_premium_pct", 50);
    await settleSold(t, {
      settledAt: sast(2026, 12, 1, 9),
      price: 100_000,
      premium: 5_000,
      commission: 3_000,
      premiumVat: 750,
      commissionVat: 450,
    });
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    if (!result.fees.available) throw new Error("fees should be available");
    expect(result.fees.current.buyerFees).toBe(5_000);
    expect(result.fees.current.sellerFees).toBe(3_000);
  });

  it("discloses sold lots with no fee row or no stored VAT instead of guessing", async () => {
    const t = makeContext();
    await seedUsers(t);
    // No payment or payout row yet: fees known, VAT unknown.
    await settleSold(t, {
      settledAt: sast(2026, 12, 1, 9),
      price: 100_000,
      premium: 12_000,
      commission: 8_000,
    });
    // A legacy sold lot with no ledger rows at all.
    await insertLot(t, {
      status: "sold",
      currentPrice: 50_000,
      settledAt: sast(2026, 12, 1, 10),
    });
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    if (!result.fees.available) throw new Error("fees should be available");
    expect(result.fees.current).toMatchObject({
      total: 20_000,
      vatOnBuyerFees: 0,
      vatOnSellerFees: 0,
      lotsMissingFees: 1,
      lotsMissingBuyerVat: 2,
      lotsMissingSellerVat: 2,
    });
    expect(result.sales.current.soldValue).toBe(150_000);
  });

  it("adds the VAT it has on each side and counts the lots it lacks, per side", async () => {
    const t = makeContext();
    await seedUsers(t);
    // Payment record but no payout record: buyer VAT known, seller VAT not.
    await settleSold(t, {
      settledAt: sast(2026, 12, 1, 9),
      price: 100_000,
      premium: 12_000,
      commission: 8_000,
      premiumVat: 1_800,
    });
    // Both records.
    await settleSold(t, {
      settledAt: sast(2026, 12, 1, 10),
      price: 50_000,
      premium: 6_000,
      commission: 4_000,
      premiumVat: 900,
      commissionVat: 600,
    });
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    if (!result.fees.available) throw new Error("fees should be available");
    expect(result.fees.current).toMatchObject({
      vatOnBuyerFees: 2_700,
      vatOnSellerFees: 600,
      lotsMissingBuyerVat: 0,
      lotsMissingSellerVat: 1,
    });
  });

  it("marks fees unavailable, not zero, when a period has more sold lots than it can read", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 201; i++) {
        await ctx.db.insert("lots", {
          title: "L",
          make: "m",
          model: "m",
          year: 2020,
          operatingHours: 1,
          location: "x",
          reservePrice: 1,
          startingPrice: 1,
          currentPrice: 10,
          minIncrement: 1,
          sellerId: SELLER,
          status: "sold",
          images: { additional: [] },
          settledAt: sast(2026, 12, 1, 9),
        });
      }
    });
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    expect(result.sales.current.capped).toBe(true);
    expect(result.sales.current.lotsSold).toBe(100);
    expect(result.fees).toEqual({ available: false });
  });

  it("counts at most 200 unsold lots and says the figure is a floor", async () => {
    const t = makeContext();
    await seedUsers(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 201; i++) {
        await ctx.db.insert("lots", {
          title: "L",
          make: "m",
          model: "m",
          year: 2020,
          operatingHours: 1,
          location: "x",
          reservePrice: 1,
          startingPrice: 1,
          currentPrice: 10,
          minIncrement: 1,
          sellerId: SELLER,
          status: "unsold",
          images: { additional: [] },
          settledAt: sast(2026, 12, 1, 9),
        });
      }
    });
    const result = await as(t, ADMIN).query(
      api.admin.dashboard.getBusinessComparison,
      {}
    );
    expect(result.sales.current.lotsStillUnsold).toBe(200);
    expect(result.sales.current.capped).toBe(true);
    // Fees depend only on the sold read, which was not cut off.
    expect(result.fees).toMatchObject({ available: true });
  });
});
