/// <reference types="vite/client" />

/**
 * Fixtures for the integration tests of the expiry settlement job.
 */

import { vi } from "vitest";
import { convexTest } from "convex-test";

import { internal } from "../_generated/api";
import { SETTLEMENT_BATCH_SIZE } from "../constants";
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

/** One hour in milliseconds. */
export const HOUR = 3_600_000;
/** The seller of every test lot. */
export const SELLER = "user_seller";
/** A bidder who settles cleanly. */
export const BIDDER = "user_bidder";
/** A bidder whose duplicate deposit rows make settling their wins throw. */
export const BROKEN = "user_broken";
/** The admin caller. */
export const ADMIN = "user_admin";
/** Opening price and winning bid. */
export const PRICE = 10_000;
/** The assignment boundary of every test lot. */
export const ASSIGNED_AT = 1_000;
/** One more lot than a single run takes. */
export const OVER_BATCH = SETTLEMENT_BATCH_SIZE + 1;

/**
 * Creates the in-memory backend these tests run against.
 *
 * @param transactionLimits - Whether to enforce Convex transaction limits
 * @returns The test backend
 */
export const createTestContext = (transactionLimits = false) =>
  convexTest({ schema, modules, transactionLimits });
/** The in-memory backend. */
export type TestContext = ReturnType<typeof createTestContext>;

/**
 * Inserts a sale that ends `endsInMs` from now.
 *
 * @param t - Test context
 * @param endsInMs - Time until the sale ends; negative when it has ended
 * @param status - The sale status
 * @returns The sale id
 */
export async function createSale(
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

/**
 * Inserts `count` assigned lots into a sale.
 *
 * @param t - Test context
 * @param auctionId - The sale
 * @param count - How many lots
 * @param options - Extension, bid and assignment options
 * @returns The lot ids
 */
export async function createLots(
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
export async function breakBidder(t: TestContext) {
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

/**
 * Adds a 5% buyer premium fee row.
 *
 * @param t - Test context
 */
export async function addPremiumFee(t: TestContext) {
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
export async function addHeavyFees(t: TestContext) {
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
export async function giveEachWinnerADeposit(
  t: TestContext,
  lotIds: Id<"lots">[]
) {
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

/**
 * Switches the settlement cron on or off.
 *
 * @param t - Test context
 * @param value - Whether the job is on
 */
export async function setCron(t: TestContext, value: boolean) {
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

/**
 * Runs the settlement cron wrapper once.
 *
 * @param t - Test context
 * @returns What the wrapper returned
 */
export const runCron = (t: TestContext) =>
  t.mutation(internal.cronJobs.settleExpiredAuctions, {});

/**
 * The distinct statuses of the given lots.
 *
 * @param t - Test context
 * @param ids - The lots
 * @returns Their distinct statuses
 */
export async function statuses(t: TestContext, ids: Id<"lots">[]) {
  return await t.run(async (ctx) => {
    const lots = await Promise.all(ids.map((id) => ctx.db.get("lots", id)));
    return [...new Set(lots.map((lot) => lot?.status))];
  });
}

/**
 * How many lots have a status.
 *
 * @param t - Test context
 * @param status - The status to count
 * @returns The number of lots
 */
export async function countLots(t: TestContext, status: "assigned" | "unsold") {
  return await t.run(async (ctx) => {
    const lots = await ctx.db
      .query("lots")
      .withIndex("by_status", (q) => q.eq("status", status))
      .collect();
    return lots.length;
  });
}

/**
 * The settlement job's stored run record.
 *
 * @param t - Test context
 * @returns The run record, or null
 */
export const settleStatus = (t: TestContext) =>
  t.run(async (ctx) =>
    ctx.db
      .query("cronStatus")
      .withIndex("by_key", (q) => q.eq("key", "settle_expired_auctions"))
      .unique()
  );

/**
 * Names of the scheduled settlement continuations.
 *
 * @param t - Test context
 * @returns The scheduled function names
 */
export async function continuations(t: TestContext) {
  const jobs = await t.run(async (ctx) =>
    ctx.db.system.query("_scheduled_functions").collect()
  );
  return jobs
    .map((job) => job.name)
    .filter((name) => name.includes("settleExpired"));
}

/**
 * A test backend with fake timers and the settlement cron on.
 *
 * @param root0 - Options
 * @param root0.transactionLimits - Whether to enforce Convex transaction limits
 * @returns The test backend
 */
export async function setup({ transactionLimits = false } = {}) {
  vi.useFakeTimers();
  const t = createTestContext(transactionLimits);
  await setCron(t, true);
  return t;
}

/**
 * Runs every scheduled function to completion.
 *
 * @param t - Test context
 * @returns Resolves once nothing is scheduled
 */
export const drain = (t: TestContext) =>
  t.finishAllScheduledFunctions(vi.runAllTimers);
