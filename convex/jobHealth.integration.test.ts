/// <reference types="vite/client" />
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import schema from "./schema";
import type * as StorageCleanup from "./storageCleanup";
import type * as WatchAlerts from "./watchAlerts";
import { sendClosingSoonAlertsHandler } from "./watchAlerts";
import { runOrphanSweep } from "./storageCleanup";

vi.mock("./watchAlerts", async (importOriginal) => ({
  ...(await importOriginal<typeof WatchAlerts>()),
  sendClosingSoonAlertsHandler: vi.fn(),
}));
vi.mock("./storageCleanup", async (importOriginal) => ({
  ...(await importOriginal<typeof StorageCleanup>()),
  runOrphanSweep: vi.fn(),
}));

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const START = Date.UTC(2026, 11, 22, 8);

async function setup() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: ADMIN,
      role: "admin",
      isVerified: true,
      createdAt: START,
      updatedAt: START,
    });
  });
  return t;
}

type Backend = Awaited<ReturnType<typeof setup>>;

const asAdmin = (t: Backend) => t.withIdentity({ subject: ADMIN });
const health = (t: Backend) => asAdmin(t).query(api.cronJobs.getJobHealth, {});
const jobHealth = async (t: Backend, key: string) =>
  (await health(t)).jobs.find((job) => job.key === key);
const statusRows = (t: Backend) =>
  t.run((ctx) => ctx.db.query("cronStatus").collect());
const toggle = (t: Backend, key: string, enabled: boolean) =>
  asAdmin(t).mutation(api.cronJobs.setCronJobEnabled, { key, enabled });
const advance = (ms: number) => {
  vi.setSystemTime(Date.now() + ms);
};

async function insertSale(
  t: Backend,
  endTime: number,
  lots: { extendedEndTime?: number }[],
  status: "published" | "draft" = "published"
) {
  await t.run(async (ctx) => {
    const auctionId = await ctx.db.insert("auctions", {
      title: "Sale",
      startTime: endTime - DAY,
      endTime,
      status,
      createdBy: ADMIN,
      createdAt: START,
      updatedAt: START,
    });
    for (const lot of lots) {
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
        sellerId: "s",
        status: "assigned",
        auctionId,
        images: [],
        ...lot,
      });
    }
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  vi.mocked(sendClosingSoonAlertsHandler)
    .mockReset()
    .mockResolvedValue({ notified: 0, hasMore: false });
  vi.mocked(runOrphanSweep)
    .mockReset()
    .mockResolvedValue({ scanned: 0, deleted: 0 });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("job run records", () => {
  it("writes nothing for a disabled job", async () => {
    const t = await setup();
    await t.mutation(internal.cronJobs.settleExpiredAuctions, {});
    await t.action(internal.cronJobs.sweepOrphanedUploads, {});
    expect(await statusRows(t)).toEqual([]);
  });

  it("records a frequent job at most once every 15 minutes", async () => {
    const t = await setup();
    const run = () => t.mutation(internal.cronJobs.sendClosingSoonAlerts, {});
    await run();
    advance(5 * MINUTE);
    await run();
    expect((await statusRows(t))[0]?.lastRunAt).toBe(START);
    advance(10 * MINUTE);
    await run();
    expect((await statusRows(t))[0]?.lastRunAt).toBe(START + 15 * MINUTE);
    expect(await statusRows(t)).toHaveLength(1);
  });

  it("records every run of a job that runs every 15 minutes", async () => {
    const t = await setup();
    await t.mutation(internal.cronJobs.sendPaymentReminders, {});
    advance(15 * MINUTE - 5);
    await t.mutation(internal.cronJobs.sendPaymentReminders, {});
    expect((await statusRows(t))[0]?.lastRunAt).toBe(Date.now());
  });

  it("records back-to-back runs of a slow job once", async () => {
    const t = await setup();
    await t.mutation(internal.cronJobs.sendPaymentReminders, {});
    advance(5_000);
    await t.mutation(internal.cronJobs.sendPaymentReminders, {});
    expect((await statusRows(t))[0]?.lastRunAt).toBe(START);
  });

  it("settles the rest of a batch when one lot throws", async () => {
    const t = await setup();
    await toggle(t, "settle_expired_auctions", true);
    await insertSale(t, START - 10 * MINUTE, [{}, {}]);
    // The second lot's seller notice is fine; make its fee read throw.
    await t.run(async (ctx) => {
      for (const value of [1, 2]) {
        await ctx.db.insert("settings", {
          key: "buyer_premium_pct",
          value,
          updatedAt: START,
        });
      }
      const lots = await ctx.db.query("lots").collect();
      const last = lots[1];
      if (!last) throw new Error("missing lot");
      await ctx.db.patch("lots", last._id, { reservePrice: 0 });
      await ctx.db.insert("bids", {
        lotId: last._id,
        bidderId: "buyer",
        amount: 5,
        timestamp: START - DAY,
        status: "valid",
      });
    });

    expect(
      await t.mutation(internal.cronJobs.settleExpiredAuctions, {})
    ).toEqual({ settled: 1, failed: 1, hasMore: false });

    const lots = await t.run((ctx) => ctx.db.query("lots").collect());
    expect(lots.map((lot) => lot.status)).toEqual(["unsold", "assigned"]);
    expect(await jobHealth(t, "settle_expired_auctions")).toMatchObject({
      state: "failing",
      lastError: expect.stringMatching(
        /^1 lot\(s\) could not be settled: .*unique/
      ) as string,
    });
    expect((await health(t)).overdue.count).toBe(1);
    await expect(
      t
        .withIdentity({ subject: "someone" })
        .query(api.cronJobs.getJobHealth, {})
    ).rejects.toThrow();

    await t.run(async (ctx) => {
      const rows = await ctx.db.query("settings").collect();
      const premiums = rows.filter((row) => row.key === "buyer_premium_pct");
      if (premiums.length !== 2) throw new Error("expected two settings");
      await ctx.db.delete("settings", premiums[1]._id);
    });
    advance(MINUTE);
    expect(
      await t.mutation(internal.cronJobs.settleExpiredAuctions, {})
    ).toEqual({ settled: 1, failed: 0, hasMore: false });
    expect(await jobHealth(t, "settle_expired_auctions")).toMatchObject({
      state: "ok",
    });
  });

  it("keeps the failure of a mutation job and rolls back its work", async () => {
    const t = await setup();
    vi.mocked(sendClosingSoonAlertsHandler).mockImplementation(async (ctx) => {
      await ctx.db.insert("settings", {
        key: "half_written",
        value: true,
        updatedAt: Date.now(),
      });
      throw new Error(`boom ${"x".repeat(1000)}`);
    });

    expect(
      await t.mutation(internal.cronJobs.sendClosingSoonAlerts, {})
    ).toEqual({ notified: 0, hasMore: false });

    expect(await t.run((ctx) => ctx.db.query("settings").collect())).toEqual(
      []
    );
    const [row] = await statusRows(t);
    expect(row).toMatchObject({ failing: true, lastFailureAt: START });
    expect(row.lastError).toContain("boom");
    expect(row.lastError?.length).toBeLessThanOrEqual(300);
    expect(await jobHealth(t, "send_closing_soon_alerts")).toMatchObject({
      state: "failing",
      lastRunAt: null,
    });
  });

  it("clears the failing state on the next good run, at once", async () => {
    const t = await setup();
    const run = () => t.mutation(internal.cronJobs.sendClosingSoonAlerts, {});
    await run();
    vi.mocked(sendClosingSoonAlertsHandler).mockRejectedValueOnce(
      new Error("boom")
    );
    advance(5 * MINUTE);
    await run();
    expect((await statusRows(t))[0]?.failing).toBe(true);
    advance(5 * MINUTE);
    await run();
    expect(await jobHealth(t, "send_closing_soon_alerts")).toMatchObject({
      state: "ok",
      lastRunAt: START + 10 * MINUTE,
      lastFailureAt: START + 5 * MINUTE,
    });
  });

  it("throttles repeated failures", async () => {
    const t = await setup();
    vi.mocked(sendClosingSoonAlertsHandler).mockRejectedValue(
      new Error("boom")
    );
    await t.mutation(internal.cronJobs.sendClosingSoonAlerts, {});
    advance(5 * MINUTE);
    await t.mutation(internal.cronJobs.sendClosingSoonAlerts, {});
    expect((await statusRows(t))[0]?.lastFailureAt).toBe(START);
  });

  it("records an action job's success and failure, and still rethrows", async () => {
    const t = await setup();
    await toggle(t, "sweep_orphaned_uploads", true);
    await t.action(internal.cronJobs.sweepOrphanedUploads, {});
    expect((await statusRows(t))[0]).toMatchObject({
      failing: false,
      lastRunAt: START,
    });
    vi.mocked(runOrphanSweep).mockRejectedValue(new Error("scan failed"));
    advance(DAY);
    await expect(
      t.action(internal.cronJobs.sweepOrphanedUploads, {})
    ).rejects.toThrow("scan failed");
    expect((await statusRows(t))[0]).toMatchObject({
      failing: true,
      lastError: "scan failed",
    });
  });
});

describe("job health", () => {
  it("is admin only", async () => {
    const t = await setup();
    await expect(t.query(api.cronJobs.getJobHealth, {})).rejects.toThrow();
  });

  it("raises no alarm for enabled jobs with no record yet", async () => {
    const t = await setup();
    advance(30 * DAY);
    const result = await health(t);
    expect(
      result.jobs.filter((job) => !["ok", "off"].includes(job.state))
    ).toEqual([]);
    expect(result.overdue).toEqual({
      count: 0,
      capped: false,
      settleEnabled: false,
    });
  });

  it("flags an enabled job past the threshold for its schedule", async () => {
    const t = await setup();
    await t.mutation(internal.cronJobs.sendClosingSoonAlerts, {});
    await t.mutation(internal.cronJobs.purgeLotViewers, {});
    advance(35 * MINUTE);
    expect((await jobHealth(t, "send_closing_soon_alerts"))?.state).toBe("ok");
    advance(MINUTE);
    expect((await jobHealth(t, "send_closing_soon_alerts"))?.state).toBe(
      "stalled"
    );
    // A daily job gets two days.
    expect((await jobHealth(t, "purge_lot_viewers"))?.state).toBe("ok");
    advance(2 * DAY);
    expect((await jobHealth(t, "purge_lot_viewers"))?.state).toBe("stalled");
  });

  it("never calls a disabled job stalled", async () => {
    const t = await setup();
    await t.mutation(internal.cronJobs.sendClosingSoonAlerts, {});
    await toggle(t, "send_closing_soon_alerts", false);
    advance(DAY);
    expect((await jobHealth(t, "send_closing_soon_alerts"))?.state).toBe("off");
  });

  it("gives a re-enabled job a full threshold, then flags it", async () => {
    const t = await setup();
    vi.mocked(sendClosingSoonAlertsHandler).mockRejectedValueOnce(
      new Error("boom")
    );
    await t.mutation(internal.cronJobs.sendClosingSoonAlerts, {});
    await toggle(t, "send_closing_soon_alerts", false);
    advance(DAY);
    await toggle(t, "send_closing_soon_alerts", true);
    expect((await jobHealth(t, "send_closing_soon_alerts"))?.state).toBe("ok");
    advance(36 * MINUTE);
    expect((await jobHealth(t, "send_closing_soon_alerts"))?.state).toBe(
      "stalled"
    );
  });

  it("flags a job switched on that never runs", async () => {
    const t = await setup();
    await t.mutation(internal.cronJobs.setAllCronJobsEnabled, {
      enabled: false,
    });
    await t.mutation(internal.cronJobs.setAllCronJobsEnabled, {
      enabled: true,
    });
    advance(36 * MINUTE);
    expect((await jobHealth(t, "settle_expired_auctions"))?.state).toBe(
      "stalled"
    );
  });

  it("does not restart the clock when an enabled job is switched on again", async () => {
    const t = await setup();
    await toggle(t, "settle_expired_auctions", true);
    advance(30 * MINUTE);
    await toggle(t, "settle_expired_auctions", true);
    advance(6 * MINUTE);
    expect((await jobHealth(t, "settle_expired_auctions"))?.state).toBe(
      "stalled"
    );
  });
});

describe("overdue settlement", () => {
  it("counts assigned lots past their effective close", async () => {
    const t = await setup();
    // Ended sale: one plain lot overdue, one extended lot still running.
    await insertSale(t, START - 10 * MINUTE, [
      {},
      { extendedEndTime: START + MINUTE },
    ]);
    // Open sale: an extension that has already passed.
    await insertSale(t, START + DAY, [
      { extendedEndTime: START - 10 * MINUTE },
      {},
    ]);
    // Within the grace period, and a draft sale: neither counts.
    await insertSale(t, START - MINUTE, [{}]);
    await insertSale(t, START - DAY, [{}], "draft");

    expect((await health(t)).overdue).toEqual({
      count: 2,
      capped: false,
      settleEnabled: false,
    });
    await toggle(t, "settle_expired_auctions", true);
    expect((await health(t)).overdue.settleEnabled).toBe(true);
  });

  it("says the count is partial past the sale cap", async () => {
    const t = await setup();
    for (let i = 0; i < 101; i++) await insertSale(t, START - DAY, []);
    expect((await health(t)).overdue).toMatchObject({
      count: 0,
      capped: true,
    });
  });

  it("caps the count", async () => {
    const t = await setup();
    await insertSale(
      t,
      START - DAY,
      Array.from({ length: 101 }, () => ({}))
    );
    expect((await health(t)).overdue).toMatchObject({
      count: 100,
      capped: true,
    });
  });
});
