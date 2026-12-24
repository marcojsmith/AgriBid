/// <reference types="vite/client" />

/**
 * The record of lots that failed to settle and the admin retry (#529). Runs the
 * real functions against an in-memory Convex backend.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  ADMIN,
  BIDDER,
  BROKEN,
  HOUR,
  addPremiumFee,
  breakBidder,
  createLots,
  createSale,
  drain,
  runCron,
  setCron,
  setup,
  statuses,
} from "./settlement.helpers";
import type { TestContext } from "./settlement.helpers";

const MINUTE = 60_000;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {
    // expected: failing lots are logged
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function addAdmin(t: TestContext) {
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: ADMIN,
      role: "admin",
      isVerified: true,
      createdAt: 1,
      updatedAt: 1,
    });
  });
}

const rows = (t: TestContext) =>
  t.run(async (ctx) => ctx.db.query("settlementFailures").collect());

const asAdmin = (t: TestContext) => t.withIdentity({ subject: ADMIN });

const list = (t: TestContext) =>
  asAdmin(t).query(api.admin.settlementFailures.list, {});

const retry = (t: TestContext, lotId: Id<"lots">) =>
  asAdmin(t).mutation(api.admin.settlementFailures.retry, { lotId });

/**
 * An ended sale with one lot whose settlement throws.
 *
 * @param t - Test context
 * @returns The sale, the lot and a function that repairs its data
 */
async function failingLot(t: TestContext) {
  const extraDeposit = await breakBidder(t);
  const sale = await createSale(t, -HOUR);
  const [lotId] = await createLots(t, sale, 1, {
    withBid: true,
    bidder: BROKEN,
  });
  const repair = () =>
    t.run(async (ctx) => {
      await ctx.db.delete("registrationDeposits", extraDeposit);
    });
  return { sale, lotId, repair };
}

const written = (t: TestContext) =>
  t.run(async (ctx) => ({
    payments: await ctx.db.query("lotPayments").collect(),
    fees: await ctx.db.query("lotFees").collect(),
    notices: await ctx.db.query("notifications").collect(),
  }));

describe("recording failed settlements", () => {
  it("keeps one row for the failing lot and settles the others", async () => {
    const t = await setup();
    await addPremiumFee(t);
    const { sale, lotId } = await failingLot(t);
    const good = await createLots(t, sale, 2, { withBid: true });

    expect(await runCron(t)).toEqual({ settled: 2, failed: 1, hasMore: false });
    await drain(t);

    expect(await statuses(t, good)).toEqual(["sold"]);
    const [row, ...others] = await rows(t);
    expect(others).toEqual([]);
    expect(row).toMatchObject({ lotId, attempts: 1 });
    expect(row.firstFailedAt).toBe(row.lastFailedAt);
    expect(row.error.length).toBeGreaterThan(0);
    expect((await written(t)).payments.map((p) => p.lotId).sort()).toEqual(
      [...good].sort()
    );
  });

  it("rewrites the row only after 15 minutes or a new error", async () => {
    const t = await setup();
    await failingLot(t);
    await runCron(t);
    const [first] = await rows(t);

    vi.advanceTimersByTime(14 * MINUTE);
    await runCron(t);
    expect(await rows(t)).toEqual([first]);

    vi.advanceTimersByTime(MINUTE);
    await runCron(t);
    const [second] = await rows(t);
    expect(second).toMatchObject({
      attempts: 2,
      firstFailedAt: first.firstFailedAt,
      lastFailedAt: first.lastFailedAt + 15 * MINUTE,
    });

    await t.run(async (ctx) => {
      await ctx.db.patch("settlementFailures", second._id, { error: "old" });
    });
    await runCron(t);
    expect(await rows(t)).toMatchObject([{ attempts: 3, error: first.error }]);
  });

  it("removes the row once a later run settles the lot", async () => {
    const t = await setup();
    const { lotId, repair } = await failingLot(t);
    await runCron(t);
    await repair();

    await runCron(t);
    await drain(t);

    expect(await statuses(t, [lotId])).toEqual(["sold"]);
    expect(await rows(t)).toEqual([]);
  });

  it("removes rows for lots that left assigned by another path", async () => {
    const t = await setup();
    const { lotId } = await failingLot(t);
    await runCron(t);
    await t.run(async (ctx) => {
      await ctx.db.delete("lots", lotId);
    });

    await runCron(t);

    expect(await rows(t)).toEqual([]);
  });

  it("starts afresh when the lot was assigned again since", async () => {
    const t = await setup();
    await addAdmin(t);
    const { lotId } = await failingLot(t);
    await runCron(t);
    await setCron(t, false);
    vi.advanceTimersByTime(MINUTE);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { saleAssignedAt: Date.now() });
    });

    expect(await list(t)).toEqual({ failures: [], capped: false });

    await t.mutation(internal.auctions.internal.settleExpiredLots, {});
    expect(await rows(t)).toEqual([]);
  });

  it("keeps the settled lots when the record cannot be written", async () => {
    const t = await setup();
    const { sale, lotId } = await failingLot(t);
    const good = await createLots(t, sale, 1);
    // Two rows for one lot make the unique lookup throw.
    await t.run(async (ctx) => {
      const row = {
        lotId,
        firstFailedAt: Date.now(),
        lastFailedAt: Date.now(),
        attempts: 1,
        error: "x",
      };
      await ctx.db.insert("settlementFailures", row);
      await ctx.db.insert("settlementFailures", row);
    });

    expect(await runCron(t)).toEqual({ settled: 1, failed: 1, hasMore: false });
    expect(await statuses(t, good)).toEqual(["unsold"]);
  });
});

describe("admin settlement failures", () => {
  it("lists the failing lot with its sale", async () => {
    const t = await setup();
    await addAdmin(t);
    const { lotId } = await failingLot(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { lotNumber: 7 });
    });
    await runCron(t);
    const [row] = await rows(t);

    expect(await list(t)).toEqual({
      capped: false,
      failures: [
        {
          lotId,
          title: "Lot 0",
          lotNumber: 7,
          saleTitle: "Sale",
          error: row.error,
          attempts: 1,
          firstFailedAt: row.firstFailedAt,
          lastFailedAt: row.lastFailedAt,
        },
      ],
    });
  });

  it("returns at most 100 rows and says there are more", async () => {
    const t = await setup();
    await addAdmin(t);
    const sale = await createSale(t, -HOUR);
    const lots = await createLots(t, sale, 101);
    await t.run(async (ctx) => {
      for (const [index, lotId] of lots.entries()) {
        await ctx.db.insert("settlementFailures", {
          lotId,
          firstFailedAt: Date.now(),
          lastFailedAt: Date.now() + index,
          attempts: 1,
          error: "x",
        });
      }
    });

    const result = await list(t);

    expect(result.capped).toBe(true);
    expect(result.failures).toHaveLength(100);
    expect(result.failures[0].lotId).toBe(lots[100]);
  });

  it("retries a repaired lot once, however often it is asked", async () => {
    const t = await setup();
    await addAdmin(t);
    await addPremiumFee(t);
    const { lotId, repair } = await failingLot(t);
    await runCron(t);
    await repair();

    expect(await retry(t, lotId)).toEqual({
      outcome: "settled",
      status: "sold",
    });
    await drain(t);
    const once = await written(t);
    expect(await retry(t, lotId)).toEqual({ outcome: "not_due" });
    await drain(t);

    expect(await rows(t)).toEqual([]);
    expect(await written(t)).toEqual(once);
    expect(once.payments).toHaveLength(1);
    expect(once.fees).toHaveLength(1);
    expect(
      once.notices.filter((n) => n.recipientId === BROKEN)
    ).not.toHaveLength(0);
    const audits = await t.run(async (ctx) =>
      ctx.db.query("auditLogs").collect()
    );
    expect(audits.filter((a) => a.action === "RETRY_SETTLEMENT")).toMatchObject(
      [
        { adminId: ADMIN, targetId: lotId, targetType: "lot" },
        { adminId: ADMIN, targetId: lotId, targetType: "lot" },
      ]
    );
  });

  it("returns and records the error when the retry fails", async () => {
    const t = await setup();
    await addAdmin(t);
    const { lotId } = await failingLot(t);

    const result = await retry(t, lotId);

    expect(result.outcome).toBe("failed");
    expect(await rows(t)).toMatchObject([
      { lotId, attempts: 1, error: "error" in result ? result.error : "" },
    ]);
    expect(await statuses(t, [lotId])).toEqual(["assigned"]);
    expect((await written(t)).payments).toEqual([]);
  });

  it.each([
    ["has not ended", HOUR, "published", undefined],
    ["is not published", -HOUR, "draft", undefined],
    ["was extended past now", -HOUR, "published", HOUR],
  ] as const)(
    "does not settle a lot whose sale %s",
    async (_case, endsInMs, status, extendsInMs) => {
      const t = await setup();
      await addAdmin(t);
      const sale = await createSale(t, endsInMs, status);
      const [lotId] = await createLots(t, sale, 1, {
        withBid: true,
        bidder: BIDDER,
        extendsInMs,
      });

      expect(await retry(t, lotId)).toEqual({ outcome: "not_due" });
      expect(await statuses(t, [lotId])).toEqual(["assigned"]);
    }
  );

  it("rejects a caller who is not an admin", async () => {
    const t = await setup();
    const { lotId, repair } = await failingLot(t);
    await repair();
    const other = t.withIdentity({ subject: BIDDER });

    await expect(
      other.query(api.admin.settlementFailures.list, {})
    ).rejects.toThrow();
    await expect(
      other.mutation(api.admin.settlementFailures.retry, { lotId })
    ).rejects.toThrow();
    await expect(
      t.mutation(api.admin.settlementFailures.retry, { lotId })
    ).rejects.toThrow();
    expect(await statuses(t, [lotId])).toEqual(["assigned"]);
  });
});
