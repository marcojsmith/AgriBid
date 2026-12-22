/// <reference types="vite/client" />

/**
 * The expiry settlement job (#425): which lots one run picks up, when it
 * continues, and that the cron switch stops a continuation. Runs the real
 * mutations against an in-memory Convex backend.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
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

const HOUR = 3_600_000;
const SELLER = "user_seller";
const BIDDER = "user_bidder";
const PRICE = 10_000;
const ASSIGNED_AT = 1_000;
/** One more lot than a single run takes. */
const OVER_BATCH = SETTLEMENT_BATCH_SIZE + 1;

const createTestContext = () => convexTest(schema, modules);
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
          bidderId: BIDDER,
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

async function continuations(t: TestContext) {
  const jobs = await t.run(async (ctx) =>
    ctx.db.system.query("_scheduled_functions").collect()
  );
  return jobs
    .map((job) => job.name)
    .filter((name) => name.includes("settleExpired"));
}

async function setup() {
  vi.useFakeTimers();
  const t = createTestContext();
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

    expect(await runCron(t)).toEqual({ settled: 2, hasMore: false });

    expect(await statuses(t, due)).toEqual(["unsold"]);
    expect(await statuses(t, waiting)).toEqual(["assigned"]);
    expect(await continuations(t)).toEqual([]);
    await drain(t);
  });

  it("does not reschedule when many lots are assigned but none is due", async () => {
    const t = await setup();
    const live = await createSale(t, HOUR);
    await createLots(t, live, OVER_BATCH);

    expect(await runCron(t)).toEqual({ settled: 0, hasMore: false });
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
      hasMore: true,
    });
    expect(await continuations(t)).toEqual(["cronJobs:settleExpiredAuctions"]);
    await drain(t);
    expect(await runCron(t)).toEqual({ settled: 0, hasMore: false });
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

    expect(await runCron(t)).toEqual({ settled: 3, hasMore: false });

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
});
