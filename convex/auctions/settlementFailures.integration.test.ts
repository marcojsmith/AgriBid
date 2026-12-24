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
  ASSIGNED_AT,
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

/**
 * Inserts a failure row directly.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @param at - When it was first and last written and last checked
 * @returns The row id
 */
async function insertRow(t: TestContext, lotId: Id<"lots">, at = Date.now()) {
  return await t.run(async (ctx) =>
    ctx.db.insert("settlementFailures", {
      lotId,
      firstFailedAt: at,
      lastFailedAt: at,
      checkedAt: at,
      attempts: 1,
      error: "x",
    })
  );
}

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

  it("rewrites the row only after 15 minutes, whatever the error", async () => {
    const t = await setup();
    await failingLot(t);
    await runCron(t);
    const [first] = await rows(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("settlementFailures", first._id, { error: "old" });
    });

    vi.advanceTimersByTime(14 * MINUTE);
    await runCron(t);
    expect(await rows(t)).toMatchObject([
      { attempts: 1, error: "old", lastFailedAt: first.lastFailedAt },
    ]);

    vi.advanceTimersByTime(MINUTE);
    await runCron(t);
    expect(await rows(t)).toMatchObject([
      {
        attempts: 2,
        error: first.error,
        firstFailedAt: first.firstFailedAt,
        lastFailedAt: first.lastFailedAt + 15 * MINUTE,
      },
    ]);
  });

  it("stores the first line without the request id, up to 300 characters", async () => {
    const t = await setup();
    const sale = await createSale(t, -HOUR);
    const [lotId] = await createLots(t, sale, 1);

    await t.mutation(internal.auctions.internal.syncSettlementFailures, {
      failures: [
        {
          lotId,
          error: `[Request ID: abc123] ${"e".repeat(400)}\n    at handler`,
        },
      ],
      now: Date.now(),
    });

    expect((await rows(t))[0].error).toBe("e".repeat(300));
  });

  it("removes the row once a later run settles the lot", async () => {
    const t = await setup();
    const { lotId, repair } = await failingLot(t);
    await runCron(t);
    await repair();
    vi.advanceTimersByTime(16 * MINUTE);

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
    vi.advanceTimersByTime(16 * MINUTE);

    await runCron(t);

    expect(await rows(t)).toEqual([]);
  });

  it("starts afresh when the lot was assigned again since", async () => {
    const t = await setup();
    const { lotId } = await failingLot(t);
    await runCron(t);
    const [old] = await rows(t);
    vi.advanceTimersByTime(MINUTE);
    const assignedAt = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { saleAssignedAt: assignedAt });
      for (const bid of await ctx.db.query("bids").collect()) {
        await ctx.db.patch("bids", bid._id, { saleAssignedAt: assignedAt });
      }
    });

    expect(await runCron(t)).toEqual({ settled: 0, failed: 1, hasMore: false });

    expect(await rows(t)).toMatchObject([
      { lotId, attempts: 1, firstFailedAt: assignedAt },
    ]);
    expect(assignedAt).toBeGreaterThan(old.firstFailedAt);
  });

  it("removes a stale row behind more than 100 current ones", async () => {
    const t = await setup();
    const live = await createSale(t, HOUR);
    const current = await createLots(t, live, 120);
    for (const lotId of current) await insertRow(t, lotId);
    vi.advanceTimersByTime(MINUTE);
    const [done] = await createLots(t, live, 1);
    await insertRow(t, done);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", done, { status: "unsold" });
    });

    vi.advanceTimersByTime(16 * MINUTE);
    await runCron(t);
    expect(await rows(t)).toHaveLength(121);
    await runCron(t);

    const left = await rows(t);
    expect(left.map((row) => row.lotId).sort()).toEqual([...current].sort());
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
        checkedAt: Date.now(),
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
    for (const [index, lotId] of lots.entries()) {
      await insertRow(t, lotId, Date.now() + index);
    }

    const result = await list(t);

    expect(result.capped).toBe(true);
    expect(result.failures).toHaveLength(100);
    expect(result.failures[0].lotId).toBe(lots[100]);
  });

  it.each([
    [150, false],
    [300, true],
  ])(
    "looks past %i newer stale rows (more may be hidden: %s)",
    async (staleCount, hidden) => {
      const t = await setup();
      await addAdmin(t);
      const sale = await createSale(t, -HOUR);
      const [real] = await createLots(t, sale, 1);
      await insertRow(t, real);
      const stale = await createLots(t, sale, staleCount);
      for (const [index, lotId] of stale.entries()) {
        await insertRow(t, lotId, Date.now() + index + 1);
        await t.run(async (ctx) => {
          await ctx.db.patch("lots", lotId, { status: "unsold" });
        });
      }

      const result = await list(t);

      expect(result.capped).toBe(hidden);
      expect(result.failures.map((f) => f.lotId)).toEqual(hidden ? [] : [real]);
    }
  );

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
    await runCron(t);
    const [first] = await rows(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("settlementFailures", first._id, { error: "old" });
    });
    await setCron(t, false);
    vi.advanceTimersByTime(MINUTE);

    const result = await retry(t, lotId);

    expect(result).toEqual({ outcome: "failed", error: first.error });
    expect(await rows(t)).toMatchObject([
      {
        lotId,
        attempts: 2,
        error: first.error,
        lastFailedAt: first.lastFailedAt + MINUTE,
      },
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
      await insertRow(t, lotId);

      expect(await retry(t, lotId)).toEqual({ outcome: "not_due" });
      expect(await statuses(t, [lotId])).toEqual(["assigned"]);
      expect(await rows(t)).toHaveLength(1);
    }
  );

  it.each([
    ["no failure row", undefined],
    ["only a row from an earlier assignment", ASSIGNED_AT - 1],
  ])("does not settle a due lot with %s", async (_case, rowAt) => {
    const t = await setup();
    await addAdmin(t);
    const sale = await createSale(t, -HOUR);
    const [lotId] = await createLots(t, sale, 1, { withBid: true });
    if (rowAt !== undefined) await insertRow(t, lotId, rowAt);

    expect(await retry(t, lotId)).toEqual({ outcome: "not_due" });
    expect(await statuses(t, [lotId])).toEqual(["assigned"]);
    expect(await rows(t)).toEqual([]);
  });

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
