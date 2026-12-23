/// <reference types="vite/client" />

/**
 * The expiry settlement job (#425): which lots one run picks up, when it
 * continues, and that the cron switch stops a continuation. Runs the real
 * mutations against an in-memory Convex backend.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "../_generated/api";
import { SETTLEMENT_BATCH_SIZE, SETTLEMENT_MAX_ATTEMPTS } from "../constants";
import { cronSettingKey } from "../cronRegistry";
import schema from "../schema";
import type { Id } from "../_generated/dataModel";

const globbedModules = import.meta.glob("../**/*.*s");
const modules: Record<string, () => Promise<unknown>> = Object.fromEntries(
  Object.entries(globbedModules).map(([path, load]) => [
    path.startsWith("./") ? `../auctions/${path.slice(2)}` : path,
    load,
  ])
);

const HOUR = 3_600_000;
const SELLER = "user_seller";
const BIDDER = "user_bidder";
/** A bidder whose duplicate deposit rows make settling their wins throw. */
const BROKEN = "user_broken";
const ADMIN = "user_admin";
const PRICE = 10_000;
const ASSIGNED_AT = 1_000;
/** One more lot than a single run takes. */
const OVER_BATCH = SETTLEMENT_BATCH_SIZE + 1;

const createTestContext = (transactionLimits = false) =>
  convexTest({ schema, modules, transactionLimits });
type TestContext = ReturnType<typeof createTestContext>;

async function createSale(
  t: TestContext,
  endsInMs: number,
  status: "draft" | "published" = "published"
) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    return await ctx.db.insert("auctions", {
      title: "Sale",
      status,
      startTime: now - 24 * HOUR,
      endTime: now + endsInMs,
      createdBy: SELLER,
      createdAt: now,
      updatedAt: now,
    });
  });
}

interface LotOptions {
  extendsInMs?: number;
  /** Adds a winning bid, so the lot settles as sold. */
  withBid?: boolean;
  /** Who holds that bid. */
  bidder?: string;
  /** A legacy relist with no assignment boundary, which goes to review. */
  unverifiable?: boolean;
}

async function createLots(
  t: TestContext,
  auctionId: Id<"auctions">,
  count: number,
  options: LotOptions = {}
) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const ids: Id<"lots">[] = [];
    for (let i = 0; i < count; i++) {
      const lotId = await ctx.db.insert("lots", {
        title: `Lot ${String(i)}`,
        make: "Make",
        model: "Model",
        year: 2020,
        operatingHours: 1,
        location: "Karoo",
        reservePrice: 0,
        startingPrice: PRICE,
        currentPrice: PRICE,
        minIncrement: 100,
        sellerId: SELLER,
        status: "assigned",
        auctionId,
        ...(options.unverifiable
          ? { settledAt: now - HOUR }
          : { saleAssignedAt: ASSIGNED_AT }),
        ...(options.extendsInMs !== undefined && {
          extendedEndTime: now + options.extendsInMs,
        }),
        images: { additional: [] },
        createdAt: now,
      });
      if (options.withBid) {
        await ctx.db.insert("bids", {
          lotId,
          bidderId: options.bidder ?? BIDDER,
          amount: PRICE,
          timestamp: now - HOUR,
          status: "valid",
          saleAssignedAt: ASSIGNED_AT,
        });
      }
      ids.push(lotId);
    }
    return ids;
  });
}

/**
 * Gives {@link BROKEN} two deposit rows, so the unique lookup made while
 * creating their payment throws after the lot, counters and fees are written.
 *
 * @param t - Test context
 * @returns The second row's id; deleting it repairs the data
 */
async function breakBidder(t: TestContext) {
  return await t.run(async (ctx) => {
    const deposit = {
      userId: BROKEN,
      reference: "AB-BAD01",
      status: "awaiting" as const,
      amount: 5000,
      createdAt: 1,
      updatedAt: 1,
    };
    await ctx.db.insert("registrationDeposits", deposit);
    return await ctx.db.insert("registrationDeposits", deposit);
  });
}

async function addPremiumFee(t: TestContext) {
  await t.run(async (ctx) => {
    await ctx.db.insert("platformFees", {
      name: "Buyer Premium",
      feeType: "percentage",
      value: 0.05,
      appliesTo: "buyer",
      isActive: true,
      visibleToBuyer: true,
      visibleToSeller: false,
      sortOrder: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  });
}

/**
 * A heavy but realistic fee set-up: a percentage and a fixed fee on each side.
 * Every extra active fee row is another read per sold lot.
 *
 * @param t - Test context
 */
async function addHeavyFees(t: TestContext) {
  await t.run(async (ctx) => {
    for (const appliesTo of ["buyer", "seller"] as const) {
      for (const [feeType, value] of [
        ["percentage", 0.05],
        ["fixed", 100],
      ] as const) {
        await ctx.db.insert("platformFees", {
          name: `${appliesTo} ${feeType}`,
          feeType,
          value,
          appliesTo,
          isActive: true,
          visibleToBuyer: true,
          visibleToSeller: true,
          sortOrder: 1,
          createdAt: 1,
          updatedAt: 1,
        });
      }
    }
  });
}

/**
 * Gives every winner their own received deposit that covers the whole payment
 * (so settlement also confirms it and creates the payout), and everyone a push
 * subscription.
 *
 * @param t - Test context
 * @param lotIds - The lots whose winners get one
 */
async function giveEachWinnerADeposit(t: TestContext, lotIds: Id<"lots">[]) {
  await t.run(async (ctx) => {
    const subscribe = (userId: string) =>
      ctx.db.insert("pushSubscriptions", {
        userId,
        endpoint: `https://push.test/${userId}`,
        p256dh: "key",
        auth: "auth",
        createdAt: 1,
      });
    await subscribe(SELLER);
    for (const [index, lotId] of lotIds.entries()) {
      const winner = `${BIDDER}_${String(index)}`;
      const bid = await ctx.db
        .query("bids")
        .withIndex("by_lot", (q) => q.eq("lotId", lotId))
        .first();
      if (!bid) throw new Error("no bid");
      await ctx.db.patch("bids", bid._id, { bidderId: winner });
      await ctx.db.insert("registrationDeposits", {
        userId: winner,
        reference: `AB-D${String(index)}`,
        status: "received",
        amount: 2 * PRICE,
        receivedAmount: 2 * PRICE,
        createdAt: 1,
        updatedAt: 1,
      });
      await subscribe(winner);
    }
  });
}

async function setCron(t: TestContext, value: boolean) {
  await t.run(async (ctx) => {
    const key = cronSettingKey("settle_expired_auctions");
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    if (existing) {
      await ctx.db.patch("settings", existing._id, { value });
    } else {
      await ctx.db.insert("settings", {
        key,
        value,
        description: "test",
        updatedAt: Date.now(),
      });
    }
  });
}

const runCron = (t: TestContext) =>
  t.mutation(internal.cronJobs.settleExpiredAuctions, {});

async function statuses(t: TestContext, ids: Id<"lots">[]) {
  return await t.run(async (ctx) => {
    const lots = await Promise.all(ids.map((id) => ctx.db.get("lots", id)));
    return [...new Set(lots.map((lot) => lot?.status))];
  });
}

async function countLots(t: TestContext, status: "assigned" | "unsold") {
  return await t.run(async (ctx) => {
    const lots = await ctx.db
      .query("lots")
      .withIndex("by_status", (q) => q.eq("status", status))
      .collect();
    return lots.length;
  });
}

const settleStatus = (t: TestContext) =>
  t.run(async (ctx) =>
    ctx.db
      .query("cronStatus")
      .withIndex("by_key", (q) => q.eq("key", "settle_expired_auctions"))
      .unique()
  );

async function continuations(t: TestContext) {
  const jobs = await t.run(async (ctx) =>
    ctx.db.system.query("_scheduled_functions").collect()
  );
  return jobs
    .map((job) => job.name)
    .filter((name) => name.includes("settleExpired"));
}

async function setup({ transactionLimits = false } = {}) {
  vi.useFakeTimers();
  const t = createTestContext(transactionLimits);
  await setCron(t, true);
  return t;
}

const drain = (t: TestContext) =>
  t.finishAllScheduledFunctions(vi.runAllTimers);

afterEach(() => {
  vi.useRealTimers();
});

describe("expiry settlement job", () => {
  it("reaches due lots behind a full batch that is not due", async () => {
    const t = await setup();
    const live = await createSale(t, HOUR);
    const draft = await createSale(t, -HOUR, "draft");
    const waiting = [
      ...(await createLots(t, live, OVER_BATCH)),
      ...(await createLots(t, draft, 3)),
    ];
    const ended = await createSale(t, -HOUR);
    const due = await createLots(t, ended, 2);

    expect(await runCron(t)).toEqual({ settled: 2, failed: 0, hasMore: false });

    expect(await statuses(t, due)).toEqual(["unsold"]);
    expect(await statuses(t, waiting)).toEqual(["assigned"]);
    expect(await continuations(t)).toEqual([]);
    await drain(t);
  });

  it("does not reschedule when many lots are assigned but none is due", async () => {
    const t = await setup();
    const live = await createSale(t, HOUR);
    await createLots(t, live, OVER_BATCH);

    expect(await runCron(t)).toEqual({ settled: 0, failed: 0, hasMore: false });
    expect(await continuations(t)).toEqual([]);
  });

  it("drains more due lots than one batch and writes fees and notices once", async () => {
    const t = await setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("platformFees", {
        name: "Buyer Premium",
        feeType: "percentage",
        value: 0.05,
        appliesTo: "buyer",
        isActive: true,
        visibleToBuyer: true,
        visibleToSeller: false,
        sortOrder: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });
    const ended = await createSale(t, -HOUR);
    const due = await createLots(t, ended, OVER_BATCH, { withBid: true });

    expect(await runCron(t)).toEqual({
      settled: SETTLEMENT_BATCH_SIZE,
      failed: 0,
      hasMore: true,
    });
    expect(await continuations(t)).toEqual(["cronJobs:settleExpiredAuctions"]);
    await drain(t);
    expect(await runCron(t)).toEqual({ settled: 0, failed: 0, hasMore: false });
    await drain(t);

    expect(await statuses(t, due)).toEqual(["sold"]);
    const { fees, payments, sold, sale } = await t.run(async (ctx) => {
      const notices = await ctx.db.query("notifications").collect();
      return {
        fees: await ctx.db.query("lotFees").collect(),
        payments: await ctx.db.query("lotPayments").collect(),
        sold: notices.filter((notice) => notice.kind === "lotSold"),
        sale: await ctx.db.get("auctions", ended),
      };
    });
    expect(fees).toHaveLength(OVER_BATCH);
    expect(new Set(fees.map((fee) => fee.lotId)).size).toBe(OVER_BATCH);
    expect(payments).toHaveLength(OVER_BATCH);
    expect(sold).toHaveLength(OVER_BATCH);
    expect(sale?.status).toBe("closed");
  });

  it("judges a soft-closed lot by its extension", async () => {
    const t = await setup();
    const ended = await createSale(t, -HOUR);
    const extended = await createLots(t, ended, OVER_BATCH, {
      extendsInMs: HOUR,
    });
    const extensionPassed = await createLots(t, ended, 1, {
      extendsInMs: -1_000,
    });
    const plain = await createLots(t, ended, 1);
    // An older sale whose close moved past a lot's extension without clearing it.
    const live = await createSale(t, HOUR);
    const legacy = await createLots(t, live, 1, { extendsInMs: -1_000 });

    expect(await runCron(t)).toEqual({ settled: 3, failed: 0, hasMore: false });

    expect(
      await statuses(t, [...extensionPassed, ...plain, ...legacy])
    ).toEqual(["unsold"]);
    expect(await statuses(t, extended)).toEqual(["assigned"]);
    expect(await continuations(t)).toEqual([]);
    const sale = await t.run(async (ctx) => ctx.db.get("auctions", ended));
    expect(sale?.status).toBe("published");
    await drain(t);
  });

  it("fills a batch across sales, including an extension ending now", async () => {
    const t = await setup();
    const older = await createSale(t, -2 * HOUR);
    const first = await createLots(t, older, SETTLEMENT_BATCH_SIZE - 1);
    const newer = await createSale(t, -HOUR);
    const second = await createLots(t, newer, 2, { extendsInMs: 0 });

    expect(await runCron(t)).toEqual({
      settled: SETTLEMENT_BATCH_SIZE,
      failed: 0,
      hasMore: true,
    });
    await drain(t);

    expect(await statuses(t, [...first, ...second])).toEqual(["unsold"]);
  });

  it("terminates when a full batch is sent to admin review", async () => {
    const t = await setup();
    const ended = await createSale(t, -HOUR);
    const legacy = await createLots(t, ended, OVER_BATCH, {
      unverifiable: true,
    });

    expect((await runCron(t)).hasMore).toBe(true);
    await drain(t);

    expect(await statuses(t, legacy)).toEqual(["pending_review"]);
    expect(await continuations(t)).toHaveLength(1);
  });

  it("stops a backlog when the cron is switched off", async () => {
    const t = await setup();
    const ended = await createSale(t, -HOUR);
    await createLots(t, ended, OVER_BATCH);

    await runCron(t);
    await setCron(t, false);
    await drain(t);

    expect(await countLots(t, "assigned")).toBe(1);
  });

  it("lets a manual run finish its backlog while the cron is off", async () => {
    const t = await setup();
    await setCron(t, false);
    const ended = await createSale(t, -HOUR);
    await createLots(t, ended, OVER_BATCH);

    await t.mutation(internal.auctions.internal.settleExpiredLots, {});
    await drain(t);

    expect(await countLots(t, "assigned")).toBe(0);
    expect(await countLots(t, "unsold")).toBe(OVER_BATCH);
  });

  it("settles the other lots when one throws, leaving that one untouched", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {
      // expected: the failing lot is logged
    });
    const t = await setup();
    await addPremiumFee(t);
    await breakBidder(t);
    const ended = await createSale(t, -HOUR);
    const [bad] = await createLots(t, ended, 1, {
      withBid: true,
      bidder: BROKEN,
    });
    const good = await createLots(t, ended, 2, { withBid: true });
    const before = await t.run(async (ctx) => ctx.db.get("lots", bad));

    expect(await runCron(t)).toEqual({ settled: 2, failed: 1, hasMore: false });
    await drain(t);

    expect(await statuses(t, good)).toEqual(["sold"]);
    const written = await t.run(async (ctx) => ({
      lot: await ctx.db.get("lots", bad),
      fees: await ctx.db.query("lotFees").collect(),
      payments: await ctx.db.query("lotPayments").collect(),
      notices: await ctx.db.query("notifications").collect(),
      activity: await ctx.db.query("userActivity").collect(),
      audits: await ctx.db.query("auditLogs").collect(),
      counters: await ctx.db.query("counters").collect(),
      sale: await ctx.db.get("auctions", ended),
    }));
    expect(written.lot).toEqual(before);
    expect(written.fees.map((row) => row.lotId).sort()).toEqual(
      [...good].sort()
    );
    expect(written.payments.map((row) => row.lotId).sort()).toEqual(
      [...good].sort()
    );
    expect(written.notices.filter((row) => row.recipientId === BROKEN)).toEqual(
      []
    );
    expect(written.activity.map((row) => row.relatedId)).not.toContain(bad);
    expect(written.audits.map((row) => row.targetId)).not.toContain(bad);
    expect(written.counters.find((row) => row.name === "lots")).toMatchObject({
      soldCount: 2,
      salesVolume: 2 * PRICE,
    });
    expect(
      written.counters.find((row) => row.name === "lotFees")
    ).toMatchObject({ buyerTotal: 2 * PRICE * 0.05 });
    expect(written.sale?.status).toBe("published");
    expect(errors).toHaveBeenCalledWith(expect.stringContaining(bad));
    expect(errors.mock.calls.flat().join(" ")).not.toContain(BROKEN);
  });

  it("settles the failed lot on a later run once its data is fixed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {
      // expected: the failing lot is logged
    });
    const t = await setup();
    const extraDeposit = await breakBidder(t);
    const ended = await createSale(t, -HOUR);
    const bad = await createLots(t, ended, 1, {
      withBid: true,
      bidder: BROKEN,
    });

    expect(await runCron(t)).toEqual({ settled: 0, failed: 1, hasMore: false });
    expect(await statuses(t, bad)).toEqual(["assigned"]);
    await t.run(async (ctx) => {
      await ctx.db.delete("registrationDeposits", extraDeposit);
    });
    expect(await runCron(t)).toEqual({ settled: 1, failed: 0, hasMore: false });
    await drain(t);

    expect(await statuses(t, bad)).toEqual(["sold"]);
    const sale = await t.run(async (ctx) => ctx.db.get("auctions", ended));
    expect(sale?.status).toBe("closed");
  });

  it("reaches lots behind a whole batch of failing lots", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {
      // expected: every failing lot is logged
    });
    const t = await setup();
    await breakBidder(t);
    const older = await createSale(t, -2 * HOUR);
    const bad = await createLots(t, older, SETTLEMENT_BATCH_SIZE, {
      withBid: true,
      bidder: BROKEN,
    });
    const newer = await createSale(t, -HOUR);
    const good = await createLots(t, newer, 2);

    expect(await runCron(t)).toEqual({
      settled: 2,
      failed: SETTLEMENT_BATCH_SIZE,
      hasMore: false,
    });
    await drain(t);

    expect(await statuses(t, good)).toEqual(["unsold"]);
    expect(await statuses(t, bad)).toEqual(["assigned"]);
  });

  it("does not reschedule itself when only failures were attempted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {
      // expected: every failing lot is logged
    });
    const t = await setup();
    await breakBidder(t);
    const ended = await createSale(t, -HOUR);
    await createLots(t, ended, SETTLEMENT_MAX_ATTEMPTS + 1, {
      withBid: true,
      bidder: BROKEN,
    });

    expect(await runCron(t)).toEqual({
      settled: 0,
      failed: SETTLEMENT_MAX_ATTEMPTS,
      hasMore: true,
    });
    expect(await continuations(t)).toEqual([]);
  });

  it("stays failing through a batch that never reaches the failed lot", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {
      // expected: the failing lot is logged
    });
    const t = await setup();
    await breakBidder(t);
    const later = await createSale(t, -HOUR);
    const bad = await createLots(t, later, 1, {
      withBid: true,
      bidder: BROKEN,
    });
    await runCron(t);
    expect(await settleStatus(t)).toMatchObject({ failing: true });

    // A full batch and more becomes due ahead of it.
    const earlier = await createSale(t, -2 * HOUR);
    await createLots(t, earlier, OVER_BATCH);

    expect(await runCron(t)).toEqual({
      settled: SETTLEMENT_BATCH_SIZE,
      failed: 0,
      hasMore: true,
    });
    expect(await settleStatus(t)).toMatchObject({ failing: true });
    await drain(t);

    expect(await statuses(t, bad)).toEqual(["assigned"]);
    expect(await settleStatus(t)).toMatchObject({ failing: true });
  });

  it("records a healthy backlog as a successful run once it is drained", async () => {
    const t = await setup();
    const ended = await createSale(t, -HOUR);
    await createLots(t, ended, OVER_BATCH);

    await runCron(t);
    await drain(t);

    expect(await settleStatus(t)).toMatchObject({
      failing: false,
      lastRunAt: expect.any(Number) as number,
    });
  });

  it("fits its heaviest run inside the transaction limits", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {
      // expected: every failing lot is logged
    });
    const t = await setup({ transactionLimits: true });
    await addHeavyFees(t);
    await breakBidder(t);
    const failingCount = SETTLEMENT_MAX_ATTEMPTS - SETTLEMENT_BATCH_SIZE;
    const oldest = await createSale(t, -3 * HOUR);
    const bad = await createLots(t, oldest, failingCount, {
      withBid: true,
      bidder: BROKEN,
    });
    const full = await createSale(t, -2 * HOUR);
    const good = await createLots(t, full, SETTLEMENT_BATCH_SIZE, {
      withBid: true,
    });
    const newest = await createSale(t, -HOUR);
    const waiting = await createLots(t, newest, 1, { withBid: true });
    await giveEachWinnerADeposit(t, [...good, ...waiting]);

    const { result, used } = await t.run(async (ctx) => {
      const run: { settled: number; failed: number; hasMore: boolean } =
        await ctx.runMutation(internal.cronJobs.settleExpiredAuctions, {});
      return { result: run, used: await ctx.meta.getTransactionMetrics() };
    });

    expect(result).toEqual({
      settled: SETTLEMENT_BATCH_SIZE,
      failed: failingCount,
      hasMore: true,
    });
    // Headroom, so a few more reads per lot do not stop settlement.
    for (const metric of Object.values(used)) {
      expect(metric.used).toBeLessThan((metric.used + metric.remaining) * 0.75);
    }
    expect(await continuations(t)).toEqual(["cronJobs:settleExpiredAuctions"]);
    const sales = await t.run(async (ctx) =>
      Promise.all(
        [oldest, full, newest].map((id) => ctx.db.get("auctions", id))
      )
    );
    expect(sales.map((sale) => sale?.status)).toEqual([
      "published",
      "closed",
      "published",
    ]);
    const payouts = await t.run(async (ctx) =>
      ctx.db.query("sellerPayouts").collect()
    );
    expect(payouts).toHaveLength(SETTLEMENT_BATCH_SIZE);

    await drain(t);
    expect(await statuses(t, [...good, ...waiting])).toEqual(["sold"]);
    expect(await statuses(t, bad)).toEqual(["assigned"]);
  }, 60_000);

  it("counts a failed lot in the admin overdue warning", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {
      // expected: the failing lot is logged
    });
    const t = await setup();
    await breakBidder(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: ADMIN,
        role: "admin",
        isVerified: true,
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const ended = await createSale(t, -HOUR);
    await createLots(t, ended, 1, { withBid: true, bidder: BROKEN });
    await runCron(t);

    const health = await t
      .withIdentity({ subject: ADMIN })
      .query(api.cronJobs.getJobHealth, {});

    expect(health.overdue).toMatchObject({ count: 1, capped: false });
  });

  it("skips a lot that is gone or no longer assigned", async () => {
    const t = await setup();
    const ended = await createSale(t, -HOUR);
    const [done, gone] = await createLots(t, ended, 2);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", done, { status: "unsold" });
      await ctx.db.delete("lots", gone);
    });

    for (const lotId of [done, gone]) {
      expect(
        await t.mutation(internal.auctions.internal.settleDueLot, {
          lotId,
          now: Date.now(),
        })
      ).toBe(false);
    }
  });
});
