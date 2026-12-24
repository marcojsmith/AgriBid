/// <reference types="vite/client" />

/**
 * The expiry settlement job (#425): which lots one run picks up, when it
 * continues, and that the cron switch stops a continuation. Runs the real
 * mutations against an in-memory Convex backend.
 */

import { describe, it, expect, vi, afterEach } from "vitest";

import { api, internal } from "../_generated/api";
import { SETTLEMENT_BATCH_SIZE, SETTLEMENT_MAX_ATTEMPTS } from "../constants";
import {
  ADMIN,
  BROKEN,
  HOUR,
  PRICE,
  OVER_BATCH,
  addHeavyFees,
  addPremiumFee,
  breakBidder,
  continuations,
  countLots,
  createLots,
  createSale,
  drain,
  giveEachWinnerADeposit,
  runCron,
  setCron,
  settleStatus,
  setup,
  statuses,
} from "./settlement.helpers";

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

  it("fits a run of failures and a full clean-up inside the limits", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {
      // expected: every failing lot is logged
    });
    const t = await setup({ transactionLimits: true });
    await addHeavyFees(t);
    await breakBidder(t);
    const ended = await createSale(t, -HOUR);
    await createLots(t, ended, SETTLEMENT_MAX_ATTEMPTS, {
      withBid: true,
      bidder: BROKEN,
    });
    const gone = await createLots(t, await createSale(t, HOUR), 100);
    await t.run(async (ctx) => {
      for (const lotId of gone) {
        await ctx.db.patch("lots", lotId, { status: "unsold" });
        await ctx.db.insert("settlementFailures", {
          lotId,
          firstFailedAt: 1,
          lastFailedAt: 1,
          checkedAt: 1,
          attempts: 1,
          error: "x",
        });
      }
    });
    vi.advanceTimersByTime(HOUR);

    const { result, used } = await t.run(async (ctx) => {
      const run: { settled: number; failed: number; hasMore: boolean } =
        await ctx.runMutation(internal.cronJobs.settleExpiredAuctions, {});
      return { result: run, used: await ctx.meta.getTransactionMetrics() };
    });

    expect(result).toEqual({
      settled: 0,
      failed: SETTLEMENT_MAX_ATTEMPTS,
      hasMore: false,
    });
    for (const metric of Object.values(used)) {
      expect(metric.used).toBeLessThan((metric.used + metric.remaining) * 0.75);
    }
    const left = await t.run(async (ctx) =>
      ctx.db.query("settlementFailures").collect()
    );
    expect(left).toHaveLength(SETTLEMENT_MAX_ATTEMPTS);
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
