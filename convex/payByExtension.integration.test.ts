/// <reference types="vite/client" />

/**
 * The admin's "allow more time" override of a won lot's pay-by date: who may
 * do it, which dates are accepted, what the buyer is told, and what the
 * reminder job does afterwards.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  MAX_PAY_BY_EXTENSION_REASON_LENGTH,
  PAY_BY_EXTENSION_MAX_DAYS,
  PAYMENT_CONFIRMATION_WAIT_TEXT,
} from "./constants";
import { defaultTextFor, pushPolicyOf } from "./lib/notificationSpecs";
import { sendPayByRemindersHandler } from "./lib/payByReminders";
import { DAY_MS, sastDateKey } from "./lib/sastDay";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const BUYER = "user_buyer";
const SELLER = "user_seller";
const ADMIN = "user_admin";
/** Tue 22 Dec 2026 11:00 SAST. */
const NOW = Date.UTC(2026, 11, 22, 9, 0);
/** Sun 20 Dec 2026 11:00 SAST: already past. */
const OLD_PAY_BY = Date.UTC(2026, 11, 20, 9, 0);
/**
 * The last millisecond of a SAST day.
 * @param key - `YYYY-MM-DD`
 * @returns Epoch ms
 */
const endOfDay = (key: string) => Date.parse(`${key}T23:59:59.999+02:00`);

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;
const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

beforeEach(() => {
  // These tests inspect queued pushes. Keep delivery timers inside the test.
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * Seeds an admin, a buyer, a seller, one sold lot and its payment.
 *
 * @param t - Test context
 * @param overrides - Payment fields to replace
 * @param overrides.status
 * @param overrides.payBy
 * @param overrides.reminderSentAt
 * @returns The lot and payment ids
 */
async function seed(
  t: Ctx,
  overrides: {
    status?: "awaiting" | "paid_claimed" | "confirmed";
    payBy?: number;
    reminderSentAt?: number;
  } = {}
): Promise<{ lotId: Id<"lots">; paymentId: Id<"lotPayments"> }> {
  return await t.run(async (ctx) => {
    for (const [userId, role] of [
      [ADMIN, "admin"],
      [BUYER, "buyer"],
      [SELLER, "seller"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: true,
        createdAt: NOW,
        updatedAt: NOW,
      });
    }
    const categoryId = await ctx.db.insert("equipmentCategories", {
      name: "Tractors",
      isActive: true,
    });
    const lotId = await ctx.db.insert("lots", {
      title: "John Deere 8R",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 1000,
      location: "Bloemfontein",
      categoryId,
      lotNumber: 4,
      reservePrice: 5000,
      startingPrice: 1000,
      currentPrice: 10_000,
      minIncrement: 100,
      images: { additional: [] },
      description: "",
      sellerId: SELLER,
      winnerId: BUYER,
      status: "sold",
    });
    const paymentId = await ctx.db.insert("lotPayments", {
      lotId,
      buyerId: BUYER,
      sellerId: SELLER,
      reference: "AB-1042",
      bid: 10_000,
      premium: 500,
      vat: 75,
      total: 10_575,
      depositCredit: 0,
      amountDue: 10_575,
      status: "awaiting",
      payBy: OLD_PAY_BY,
      createdAt: NOW - 5 * DAY_MS,
      updatedAt: NOW - 5 * DAY_MS,
      ...overrides,
    });
    return { lotId, paymentId };
  });
}

const extend = (
  t: Ctx,
  paymentId: Id<"lotPayments">,
  date = "2026-12-30",
  reason = "Bank holiday delay",
  subject = ADMIN
) =>
  as(t, subject).mutation(api.admin.lotPayments.extendLotPayBy, {
    paymentId,
    date,
    reason,
  });

const payment = (t: Ctx, id: Id<"lotPayments">) =>
  t.run((ctx) => ctx.db.get("lotPayments", id));

const buyerRows = (t: Ctx) =>
  t.run((ctx) =>
    ctx.db
      .query("notifications")
      .withIndex("by_recipient_eventKey", (q) => q.eq("recipientId", BUYER))
      .collect()
  );

const auditRows = (t: Ctx) =>
  t.run((ctx) => ctx.db.query("auditLogs").take(10));

describe("extendLotPayBy access", () => {
  it("refuses signed-out and non-admin callers, changing nothing", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);

    await expect(
      t.mutation(api.admin.lotPayments.extendLotPayBy, {
        paymentId,
        date: "2026-12-30",
        reason: "x",
      })
    ).rejects.toThrow();
    await expect(
      extend(t, paymentId, "2026-12-30", "x", BUYER)
    ).rejects.toThrow();
    await expect(
      extend(t, paymentId, "2026-12-30", "x", SELLER)
    ).rejects.toThrow();

    expect((await payment(t, paymentId))?.payBy).toBe(OLD_PAY_BY);
    expect(await auditRows(t)).toHaveLength(0);
  });

  it("refuses a payment that does not exist", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);
    await t.run((ctx) => ctx.db.delete("lotPayments", paymentId));

    await expect(extend(t, paymentId)).rejects.toThrow("Payment not found");
  });

  it.each([
    ["paid_claimed", "The buyer says they've paid"],
    ["confirmed", "already confirmed"],
  ] as const)("refuses a %s payment", async (status, message) => {
    const t = makeContext();
    const { paymentId } = await seed(t, { status });

    await expect(extend(t, paymentId)).rejects.toThrow(message);
    expect((await payment(t, paymentId))?.payBy).toBe(OLD_PAY_BY);
  });
});

describe("extendLotPayBy dates and reason", () => {
  it("stores the end of the chosen South African day", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);

    await extend(t, paymentId, "2026-12-30");

    const row = await payment(t, paymentId);
    expect(row?.payBy).toBe(endOfDay("2026-12-30"));
    expect(row?.updatedAt).toBe(NOW);
  });

  it("accepts today and the last allowed day", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);
    const last = sastDateKey(NOW + PAY_BY_EXTENSION_MAX_DAYS * DAY_MS);

    await extend(t, paymentId, "2026-12-22");
    await extend(t, paymentId, last);

    expect((await payment(t, paymentId))?.payBy).toBe(endOfDay(last));
  });

  it.each(["", "30/12/2026", "2026-02-30", "soon"])(
    "refuses the invalid date %j",
    async (date) => {
      const t = makeContext();
      const { paymentId } = await seed(t);

      await expect(extend(t, paymentId, date)).rejects.toThrow("valid date");
    }
  );

  it("refuses a day in the past", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);

    await expect(extend(t, paymentId, "2026-12-21")).rejects.toThrow("past");
  });

  it("refuses the current pay-by day and anything before it", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t, {
      payBy: Date.UTC(2026, 11, 28, 9, 0),
    });

    for (const date of ["2026-12-28", "2026-12-27"]) {
      await expect(extend(t, paymentId, date)).rejects.toThrow(
        "after the current pay-by date"
      );
    }
  });

  it("refuses more than the limit from now", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);
    const tooFar = sastDateKey(NOW + (PAY_BY_EXTENSION_MAX_DAYS + 1) * DAY_MS);

    await expect(extend(t, paymentId, tooFar)).rejects.toThrow("60 days");
  });

  it("never lets a stale dialog shorten a later date", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);

    await extend(t, paymentId, "2027-01-15");
    await expect(extend(t, paymentId, "2026-12-30")).rejects.toThrow(
      "after the current pay-by date"
    );
    await expect(extend(t, paymentId, "2027-01-15")).rejects.toThrow(
      "after the current pay-by date"
    );

    expect((await payment(t, paymentId))?.payBy).toBe(endOfDay("2027-01-15"));
    expect(await auditRows(t)).toHaveLength(1);
  });

  it("requires a reason of a sensible length", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);

    await expect(extend(t, paymentId, "2026-12-30", "   ")).rejects.toThrow(
      "reason"
    );
    await expect(
      extend(
        t,
        paymentId,
        "2026-12-30",
        "x".repeat(MAX_PAY_BY_EXTENSION_REASON_LENGTH + 1)
      )
    ).rejects.toThrow("at most");
    expect((await payment(t, paymentId))?.payBy).toBe(OLD_PAY_BY);
  });
});

describe("extendLotPayBy around South African midnight", () => {
  it("takes 'today' from South Africa, not UTC", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);
    // 22:30 UTC on the 22nd is 00:30 on the 23rd in South Africa.
    const now = Date.parse("2026-12-22T22:30:00Z");
    vi.setSystemTime(now);

    await expect(extend(t, paymentId, "2026-12-22")).rejects.toThrow("past");
    const tooFar = sastDateKey(now + (PAY_BY_EXTENSION_MAX_DAYS + 1) * DAY_MS);
    await expect(extend(t, paymentId, tooFar)).rejects.toThrow("60 days");
    await extend(t, paymentId, "2026-12-23");

    const row = await payment(t, paymentId);
    expect(row?.payBy).toBe(endOfDay("2026-12-23"));
    // Under a day away, so no second message.
    expect(row?.reminderSentAt).toBe(now);
  });
});

describe("extendLotPayBy side effects", () => {
  it("audits the reference, both dates and the trimmed reason", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seed(t);

    await extend(t, paymentId, "2026-12-30", "  Buyer is away  ");

    const [entry] = await auditRows(t);
    expect(entry).toMatchObject({
      adminId: ADMIN,
      action: "LOT_PAY_BY_EXTENDED",
      targetId: lotId,
      targetType: "lot",
      details:
        "AB-1042: pay-by date 20 Dec 2026 changed to 30 Dec 2026. Reason: Buyer is away",
    });
  });

  it("tells the buyer on their one payment row, without the reason", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seed(t);

    await extend(t, paymentId, "2026-12-30", "SECRET-REASON");

    const rows = await buyerRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "payByExtended",
      category: "bids",
      type: "info",
      title: "You have more time to pay",
      link: `/dashboard/bids?tab=won&lot=${lotId}`,
      eventKey: `payment:${paymentId}`,
      target: { type: "payment", paymentId, lotId },
      isRead: false,
    });
    expect(rows[0].message.replaceAll("\u00a0", " ")).toBe(
      "Pay R 10 575 for Lot 4 by Wed 30 Dec."
    );
    expect(JSON.stringify(rows)).not.toContain("SECRET-REASON");
  });

  it("follows the 'Lots you win' push preference", () => {
    expect(pushPolicyOf("payByExtended")).toBe("lotsWon");
  });

  it("turns an older payment notice into the new one, unread again", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);
    await t.run((ctx) =>
      ctx.db.insert("notifications", {
        recipientId: BUYER,
        type: "success",
        title: "You won this lot",
        message: "old",
        link: "/dashboard/bids",
        isRead: true,
        createdAt: 1,
        kind: "lotWon",
        category: "bids",
        eventKey: `payment:${paymentId}`,
      })
    );

    await extend(t, paymentId, "2026-12-30");
    let rows = await buyerRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "payByExtended", isRead: false });

    // A second extension is news again.
    await t.run((ctx) =>
      ctx.db.patch("notifications", rows[0]._id, { isRead: true })
    );
    await extend(t, paymentId, "2027-01-05");
    rows = await buyerRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0].isRead).toBe(false);
    expect(rows[0].message).toContain("Tue 5 Jan");
  });

  it("keeps the reason out of every buyer payment query", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seed(t);
    await extend(t, paymentId, "2026-12-30", "SECRET-REASON");
    const buyer = as(t, BUYER);

    const answers = await Promise.all([
      buyer.query(api.lotPayments.getMyWonLots, {
        paginationOpts: { numItems: 10, cursor: null },
      }),
      buyer.query(api.lotPayments.getMyPaymentSummary, {}),
      buyer.query(api.lotPayments.getMyCollectionDetails, { lotId }),
    ]);

    expect(JSON.stringify(answers)).not.toContain("SECRET-REASON");
  });

  it("still accepts a late 'I've paid'", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seed(t);

    await as(t, BUYER).mutation(api.lotPayments.claimLotPaid, { lotId });

    expect((await payment(t, paymentId))?.status).toBe("paid_claimed");
  });

  it("still accepts a late 'I've paid' after an extension has passed", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seed(t);
    await extend(t, paymentId, "2026-12-30");
    vi.setSystemTime(Date.parse("2027-01-03T09:00:00+02:00"));

    await as(t, BUYER).mutation(api.lotPayments.claimLotPaid, { lotId });

    expect((await payment(t, paymentId))?.status).toBe("paid_claimed");
  });

  it("takes the payment out of the admin's late payments", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);
    const late = async () => {
      const work = await as(t, ADMIN).query(
        api.admin.dashboard.getTodayQueues,
        {}
      );
      return work.queues.find((queue) => queue.key === "latePayments")?.count;
    };
    expect(await late()).toBe(1);

    await extend(t, paymentId, "2026-12-30");

    expect((await late()) ?? 0).toBe(0);
  });
});

describe("the extension push", () => {
  /**
   * Gives the buyer a push subscription and, optionally, switches "Lots you
   * win" off.
   *
   * @param t - Test context
   * @param lotsWon - The saved preference
   * @returns A promise that resolves once both rows are written
   */
  const subscribe = (t: Ctx, lotsWon?: boolean) =>
    t.run(async (ctx) => {
      await ctx.db.insert("pushSubscriptions", {
        userId: BUYER,
        endpoint: "https://fcm.googleapis.com/fcm/send/buyer",
        p256dh: "p256dh",
        auth: "auth",
        createdAt: NOW,
      });
      if (lotsWon !== undefined) {
        await ctx.db.insert("userPreferences", {
          userId: BUYER,
          notificationsLotsWon: lotsWon,
          updatedAt: NOW,
        });
      }
    });

  const queued = (t: Ctx) =>
    t.run(async (ctx) =>
      JSON.stringify(
        await ctx.db.system.query("_scheduled_functions").collect()
      )
    );

  it("names the lot and the new day, never the amount", async () => {
    const t = makeContext();
    const { lotId, paymentId } = await seed(t);
    await subscribe(t);

    await extend(t, paymentId, "2026-12-30");

    const jobs = await queued(t);
    expect(jobs).toContain('"kind":"pending"');
    expect(jobs).toContain("Lot 4: you now have until Wed 30 Dec to pay.");
    expect(jobs).toContain(`/dashboard/bids?tab=won&lot=${lotId}`);
    expect(jobs).not.toMatch(/10.{0,6}575/);
  });

  it("queues none with 'Lots you win' off, and keeps the in-app row", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);
    await subscribe(t, false);

    await extend(t, paymentId, "2026-12-30");

    expect(await queued(t)).not.toContain("sendPushBatch");
    expect(await buyerRows(t)).toHaveLength(1);
  });
});

describe("pay-by reminders after an extension", () => {
  const remind = (t: Ctx, at: number) => {
    vi.setSystemTime(at);
    return t.run((ctx) => sendPayByRemindersHandler(ctx, at));
  };

  it("reminds again for the new date, once, not during the night", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t, { reminderSentAt: NOW - 3 * DAY_MS });
    await extend(t, paymentId, "2026-12-30");
    expect((await payment(t, paymentId))?.reminderSentAt).toBeUndefined();

    // 00:05 SAST on the day: due, but held until the quiet hours end.
    const night = Date.parse("2026-12-30T00:05:00+02:00");
    expect(await remind(t, night)).toEqual({ sent: 0, hasMore: false });
    expect((await payment(t, paymentId))?.reminderSentAt).toBeUndefined();

    const morning = Date.parse("2026-12-30T06:05:00+02:00");
    expect((await remind(t, morning)).sent).toBe(1);
    expect((await remind(t, morning + 15 * 60_000)).sent).toBe(0);
    const [row] = await buyerRows(t);
    expect(row).toMatchObject({
      kind: "payByReminder",
      title: "Payment due today",
    });
  });

  it("sends the rows that are due now and holds the end-of-day ones", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);
    await extend(t, paymentId, "2026-12-30");
    const timedId = await t.run(async (ctx) => {
      const row = await ctx.db.get("lotPayments", paymentId);
      if (!row) throw new Error("missing");
      return await ctx.db.insert("lotPayments", {
        lotId: row.lotId,
        buyerId: row.buyerId,
        sellerId: row.sellerId,
        bid: row.bid,
        premium: row.premium,
        vat: row.vat,
        total: row.total,
        depositCredit: row.depositCredit,
        amountDue: row.amountDue,
        status: "awaiting",
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        reference: "AB-2000",
        payBy: Date.parse("2026-12-30T11:00:00+02:00"),
      });
    });

    const night = Date.parse("2026-12-30T00:05:00+02:00");
    expect(await remind(t, night)).toEqual({ sent: 1, hasMore: false });
    expect((await payment(t, timedId))?.reminderSentAt).toBe(night);
    expect((await payment(t, paymentId))?.reminderSentAt).toBeUndefined();
  });

  it("still sends late in the evening if the job was down all day", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);
    await extend(t, paymentId, "2026-12-30");

    const evening = Date.parse("2026-12-30T21:30:00+02:00");
    expect((await remind(t, evening)).sent).toBe(1);
    expect((await buyerRows(t))[0].kind).toBe("payByReminder");
  });

  it("sends no second message when the new date is under a day away", async () => {
    const t = makeContext();
    const { paymentId } = await seed(t);

    await extend(t, paymentId, "2026-12-22");

    expect((await payment(t, paymentId))?.reminderSentAt).toBe(NOW);
    expect((await remind(t, NOW + 15 * 60_000)).sent).toBe(0);
    expect((await buyerRows(t))[0].kind).toBe("payByExtended");
  });
});

describe("payment notice wording", () => {
  it("words the claimed notice with the one confirmation sentence", () => {
    expect(defaultTextFor("paymentClaimed", { lotNumber: 4 }).message).toBe(
      `We're checking your payment for Lot 4. ${PAYMENT_CONFIRMATION_WAIT_TEXT}`
    );
  });
});
