/// <reference types="vite/client" />

/**
 * Notifications backend (ADR 0024) against an in-memory Convex backend:
 * `notify` (kinds, targets, snapshots, dedupe, in-place refresh and the push
 * policy), every emitter's real flow, the inbox and unread count and
 * `markAllRead`, with their authorisation, pagination and bounds.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { encryptPII } from "./lib/encryption";
import { formatRandToCent } from "./lib/money";
import { notify } from "./lib/notify";
import { sendDueSaleRemindersHandler } from "./push";
import {
  NOTIFICATION_KINDS,
  categoryOf,
  defaultLinkFor,
  defaultTextFor,
  pushPolicyOf,
  type NotificationKind,
  type NotificationTarget,
} from "./lib/notificationSpecs";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const SELLER = "user_seller";
const BIDDER_A = "user_bidder_a";
const BIDDER_B = "user_bidder_b";
const STRANGER = "user_stranger";
const SELLER_PHONE = "+27825550147";
const SELLER_ADDRESS = "14 Kiewiet Road, Wolmaransstad";
const MINUTE = 60_000;
const START_PRICE = 10_000;
const MIN_INCREMENT = 100;
const RESERVE = 0;

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

// Seeds profiles, deposits, counters, fees, a category and a live sale.
async function seedMarket(t: Ctx) {
  const phone = await encryptPII(SELLER_PHONE);
  return await t.run(async (ctx) => {
    const now = Date.now();
    const categoryId = await ctx.db.insert("equipmentCategories", {
      name: "Tractors",
      isActive: true,
    });
    const users: [string, "buyer" | "seller" | "admin"][] = [
      [ADMIN, "admin"],
      [SELLER, "seller"],
      [BIDDER_A, "buyer"],
      [BIDDER_B, "buyer"],
      [STRANGER, "buyer"],
    ];
    for (const [userId, role] of users) {
      await ctx.db.insert("profiles", {
        userId,
        name: userId,
        role,
        isVerified: true,
        kycStatus: "verified",
        ...(userId === SELLER ? { phoneNumber: phone } : {}),
        createdAt: now,
        updatedAt: now,
      });
      if (role !== "admin") {
        await ctx.db.insert("registrationDeposits", {
          userId,
          reference: `AB-${userId.slice(-5).toUpperCase()}`,
          status: "received",
          amount: 5000,
          receivedAt: now,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    await ctx.db.insert("counters", {
      name: "lots",
      total: 0,
      active: 0,
      soldCount: 0,
      salesVolume: 0,
      updatedAt: now,
    });
    await ctx.db.insert("platformFees", {
      name: "Buyer Premium",
      feeType: "percentage",
      value: 0.05,
      appliesTo: "buyer",
      isActive: true,
      visibleToBuyer: true,
      visibleToSeller: false,
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    });
    const auctionId = await ctx.db.insert("auctions", {
      title: "Year End Sale",
      status: "published",
      startTime: now - 10 * MINUTE,
      endTime: now + 10 * MINUTE,
      createdBy: SELLER,
      createdAt: now,
      updatedAt: now,
    });
    return { categoryId, auctionId };
  });
}

type World = Awaited<ReturnType<typeof seedMarket>>;

// Inserts an assigned lot with the given reserve.
async function createLot(
  t: Ctx,
  world: World,
  options: { reservePrice?: number; lotNumber?: number; title?: string } = {}
): Promise<Id<"lots">> {
  return await t.run(async (ctx) => {
    const counter = await ctx.db.query("counters").first();
    if (counter) {
      await ctx.db.patch("counters", counter._id, { active: 1, total: 1 });
    }
    return await ctx.db.insert("lots", {
      title: options.title ?? "John Deere 8R",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 1000,
      location: "Wolmaransstad",
      categoryId: world.categoryId,
      reservePrice: options.reservePrice ?? RESERVE,
      startingPrice: START_PRICE,
      currentPrice: START_PRICE,
      minIncrement: MIN_INCREMENT,
      sellerId: SELLER,
      status: "assigned",
      auctionId: world.auctionId,
      lotNumber: options.lotNumber ?? 4,
      images: { additional: [] },
      createdAt: Date.now(),
    });
  });
}

// Places a bid as `subject`, releasing that user's cooldown first.
async function placeBid(
  t: Ctx,
  subject: string,
  lotId: Id<"lots">,
  amount: number,
  maxBid?: number
): Promise<void> {
  await t.run(async (ctx) => {
    const cooldown = await ctx.db
      .query("bidCooldowns")
      .withIndex("by_userId", (q) => q.eq("userId", subject))
      .unique();
    if (cooldown) {
      await ctx.db.patch("bidCooldowns", cooldown._id, { lastBidAt: 0 });
    }
  });
  await t
    .withIdentity({ subject })
    .mutation(api.auctions.mutations.bidding.placeBid, {
      lotId,
      amount,
      maxBid,
    });
}

// The profile id of a user.
async function profileIdOf(
  ctx: MutationCtx,
  userId: string
): Promise<Id<"profiles">> {
  const row = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  if (!row) throw new Error(`No profile for ${userId}`);
  return row._id;
}

// The deposit row of a user.
async function depositRowOf(
  ctx: MutationCtx,
  userId: string
): Promise<Doc<"registrationDeposits">> {
  const row = await ctx.db
    .query("registrationDeposits")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  if (!row) throw new Error(`No deposit for ${userId}`);
  return row;
}

// The payment id of a lot.
async function paymentIdOf(
  t: Ctx,
  lotId: Id<"lots">
): Promise<Id<"lotPayments">> {
  const row = await t.run(async (ctx) =>
    ctx.db
      .query("lotPayments")
      .withIndex("by_lotId", (q) => q.eq("lotId", lotId))
      .unique()
  );
  if (!row) throw new Error("No payment for the lot");
  return row._id;
}

// Every notification row, oldest first.
async function allRows(t: Ctx): Promise<Doc<"notifications">[]> {
  return await t.run(async (ctx) =>
    ctx.db.query("notifications").order("asc").collect()
  );
}

// Notification rows of one user and kind.
async function rowsFor(
  t: Ctx,
  recipientId: string,
  kind: string
): Promise<Doc<"notifications">[]> {
  return (await allRows(t)).filter(
    (row) => row.recipientId === recipientId && row.kind === kind
  );
}

// Ends the sale and runs the settlement job.
async function closeAndSettle(t: Ctx, auctionId: Id<"auctions">) {
  await t.run(async (ctx) => {
    await ctx.db.patch("auctions", auctionId, { endTime: Date.now() - 1_000 });
  });
  return await t.mutation(internal.auctions.internal.settleExpiredLots, {});
}

describe("notify (ADR 0024)", () => {
  it("derives category, wording and link from the kind and snapshot", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lot = await createLot(t, world);
    await t.run(async (ctx: MutationCtx) => {
      await notify(ctx, {
        recipientId: BIDDER_A,
        kind: "lotWon",
        target: { type: "lot", lotId: lot },
        snapshot: {
          lotTitle: "John Deere 8R",
          lotNumber: 4,
          amount: 99696,
          payBy: Date.UTC(2026, 11, 1, 9, 0),
        },
        eventKey: `won:${String(lot)}`,
      });
    });
    const [row] = await rowsFor(t, BIDDER_A, "lotWon");
    expect(row.category).toBe("bids");
    expect(row.type).toBe("success");
    expect(row.title).toBe("You won this lot");
    expect(row.message).toContain("You won Lot 4 John Deere 8R.");
    expect(row.message).toContain("R 99 696");
    expect(row.link).toBe("/dashboard/bids?tab=won");
    expect(row.eventKey).toBe(`won:${String(lot)}`);
    expect(row.target).toEqual({ type: "lot", lotId: lot });
    expect(row.snapshot?.amount).toBe(99696);
  });

  it("gives every kind a category, default wording and push policy", () => {
    for (const kind of NOTIFICATION_KINDS) {
      expect(["bids", "selling", "account", "admin"]).toContain(
        categoryOf(kind)
      );
      const text = defaultTextFor(kind, {});
      expect(typeof text.title).toBe("string");
      expect(typeof text.message).toBe("string");
      expect(pushPolicyOf(kind)).toBeDefined();
    }
    expect(defaultTextFor("payByReminder", { dueLabel: "today" }).title).toBe(
      "Payment due today"
    );
    expect(
      defaultTextFor("payByReminder", { dueLabel: "tomorrow" }).title
    ).toBe("Payment due tomorrow");
  });

  it("is idempotent on eventKey: a retried write adds no second row", async () => {
    const t = makeContext();
    await seedMarket(t);
    const write = () =>
      t.run(async (ctx: MutationCtx) =>
        notify(ctx, {
          recipientId: SELLER,
          kind: "lotSold",
          snapshot: { lotTitle: "Case JX45T", amount: 52000 },
          eventKey: "sold:lot-1",
        })
      );
    const first = await write();
    const second = await write();
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(await rowsFor(t, SELLER, "lotSold")).toHaveLength(1);
  });

  it("refreshes a row in place when asked, marking it unread and moving it to now", async () => {
    const t = makeContext();
    await seedMarket(t);
    const id = await t.run(async (ctx: MutationCtx) =>
      notify(ctx, {
        recipientId: SELLER,
        kind: "sellerNewTopBid",
        snapshot: { lotTitle: "Case JX45T", amount: 97000 },
        eventKey: "top-bid:lot-1",
        onExisting: "refresh",
        push: false,
      })
    );
    if (!id) throw new Error("Expected a new row");
    await t.run(async (ctx) => {
      await ctx.db.patch("notifications", id, {
        isRead: true,
        createdAt: 1,
      });
    });
    const again = await t.run(async (ctx: MutationCtx) =>
      notify(ctx, {
        recipientId: SELLER,
        kind: "sellerNewTopBid",
        snapshot: { lotTitle: "Case JX45T", amount: 98500 },
        eventKey: "top-bid:lot-1",
        onExisting: "refresh",
        push: false,
      })
    );
    expect(again).toBe(id);
    const rows = await rowsFor(t, SELLER, "sellerNewTopBid");
    expect(rows).toHaveLength(1);
    expect(rows[0].isRead).toBe(false);
    expect(rows[0].createdAt).toBeGreaterThan(1);
    expect(rows[0].snapshot?.amount).toBe(98500);
    expect(rows[0].message).toContain("R 98 500");
  });

  it("moves a refreshed row to the new kind, category and target", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    const id = await t.run(async (ctx: MutationCtx) =>
      notify(ctx, {
        recipientId: SELLER,
        kind: "sellerNewTopBid",
        eventKey: "moving-row",
        push: false,
      })
    );
    await t.run(async (ctx: MutationCtx) =>
      notify(ctx, {
        recipientId: SELLER,
        kind: "outbid",
        target: { type: "lot", lotId },
        eventKey: "moving-row",
        onExisting: "refresh",
        push: false,
      })
    );

    expect(await rowsFor(t, SELLER, "sellerNewTopBid")).toHaveLength(0);
    const [row] = await rowsFor(t, SELLER, "outbid");
    expect(row).toMatchObject({
      _id: id,
      category: "bids",
      target: { type: "lot", lotId },
    });
  });

  it("queues a push only where the kind's switch allows it", async () => {
    const t = makeContext();
    await seedMarket(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("pushSubscriptions", {
        userId: BIDDER_A,
        endpoint: "https://push.example.test/a",
        p256dh: "p",
        auth: "a",
        createdAt: Date.now(),
      });
      await ctx.db.insert("userPreferences", {
        userId: BIDDER_B,
        notificationsLotsWon: false,
        updatedAt: Date.now(),
      });
    });
    const scheduledFor = async (userId: string, kind: string) => {
      await t.run(async (ctx: MutationCtx) =>
        notify(ctx, {
          recipientId: userId,
          kind: kind as "lotWon",
          snapshot: { lotTitle: "Tractor", lotNumber: 2, amount: 1 },
          eventKey: `${kind}:${userId}`,
        })
      );
      return await t.run(async (ctx) => {
        const rows = await ctx.db.system
          .query("_scheduled_functions")
          .collect();
        return rows.filter((row) => row.args.length > 0).length;
      });
    };
    const before = await scheduledFor(BIDDER_A, "lotWon");
    expect(before).toBeGreaterThan(0);
    // The switch is off for BIDDER_B: no push is queued for them.
    const beforeB = await t.run(
      async (ctx) =>
        (await ctx.db.system.query("_scheduled_functions").collect()).length
    );
    await t.run(async (ctx: MutationCtx) =>
      notify(ctx, {
        recipientId: BIDDER_B,
        kind: "lotWon",
        snapshot: { lotTitle: "Tractor", lotNumber: 3, amount: 1 },
        eventKey: "lotWon:b",
      })
    );
    const afterB = await t.run(
      async (ctx) =>
        (await ctx.db.system.query("_scheduled_functions").collect()).length
    );
    expect(afterB).toBe(beforeB);
  });

  it("keeps personal data out of snapshots and messages", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await placeBid(t, BIDDER_A, lotId, START_PRICE + MIN_INCREMENT);
    await closeAndSettle(t, world.auctionId);
    const text = JSON.stringify(await allRows(t));
    expect(text).not.toContain(SELLER_PHONE);
    expect(text).not.toContain("0825550147");
    expect(text).not.toContain(SELLER_ADDRESS);
  });
});

describe("emitters", () => {
  it("sends the seller one top-bid notice per lot, updated in place", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 500_000 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    const [first] = await rowsFor(t, SELLER, "sellerNewTopBid");
    expect(first.snapshot?.amount).toBe(START_PRICE);
    await t.run(async (ctx) => {
      await ctx.db.patch("notifications", first._id, { isRead: true });
    });
    await placeBid(t, BIDDER_B, lotId, START_PRICE + MIN_INCREMENT);
    const rows = await rowsFor(t, SELLER, "sellerNewTopBid");
    expect(rows).toHaveLength(1);
    expect(rows[0]._id).toBe(first._id);
    expect(rows[0].isRead).toBe(false);
    expect(rows[0].snapshot?.amount).toBe(START_PRICE + MIN_INCREMENT);
    expect(await rowsFor(t, SELLER, "sellerReserveMet")).toHaveLength(0);
  });

  it("sends the seller the reserve-met notice once, when the reserve is first met", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 15_000 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    expect(await rowsFor(t, SELLER, "sellerReserveMet")).toHaveLength(0);
    await placeBid(t, BIDDER_B, lotId, 15_000);
    await placeBid(t, BIDDER_A, lotId, 15_100);
    const met = await rowsFor(t, SELLER, "sellerReserveMet");
    expect(met).toHaveLength(1);
    expect(met[0].snapshot?.amount).toBe(15_000);
  });

  it("gives the sale outcome: winner, losers and seller, and nobody else", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 0 });
    await placeBid(t, BIDDER_B, lotId, START_PRICE);
    await placeBid(t, BIDDER_A, lotId, START_PRICE + MIN_INCREMENT);
    await closeAndSettle(t, world.auctionId);
    await flushScheduled(t);

    const lost = await rowsFor(t, BIDDER_B, "lotLost");
    expect(lost).toHaveLength(1);
    expect(lost[0].title).toBe("You didn't win this lot");
    expect(lost[0].message).toContain("sold for R 10 100");
    expect(await rowsFor(t, BIDDER_A, "lotLost")).toHaveLength(0);
    expect(await rowsFor(t, STRANGER, "lotLost")).toHaveLength(0);
    expect(await rowsFor(t, SELLER, "lotLost")).toHaveLength(0);
    expect(await rowsFor(t, BIDDER_A, "lotWon")).toHaveLength(1);
    const sold = await rowsFor(t, SELLER, "lotSold");
    expect(sold).toHaveLength(1);
    expect(sold[0].message).toBe("John Deere 8R sold for R 10 100.");
  });

  it("tells the top bidder and seller about a below-reserve bid and the accepted sale", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 50_000 });
    await placeBid(t, BIDDER_B, lotId, START_PRICE);
    await placeBid(t, BIDDER_A, lotId, START_PRICE + MIN_INCREMENT);
    await closeAndSettle(t, world.auctionId);
    expect(await rowsFor(t, SELLER, "reserveDecisionNeeded")).toHaveLength(1);
    expect(await rowsFor(t, BIDDER_A, "bidWithSeller")).toHaveLength(1);

    await t
      .withIdentity({ subject: SELLER })
      .mutation(api.auctions.mutations.consideration.acceptTopBid, {
        lotId,
        expectedAmount: START_PRICE + MIN_INCREMENT,
      });
    await flushScheduled(t);
    expect(await rowsFor(t, SELLER, "lotSold")).toHaveLength(1);
    const lost = await rowsFor(t, BIDDER_B, "lotLost");
    expect(lost).toHaveLength(1);
    expect(await rowsFor(t, BIDDER_A, "lotWon")).toHaveLength(1);
  });

  it("returns a lot with its saved reason to the seller", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 0 });
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        status: "pending_review",
        auctionId: undefined,
        lotNumber: undefined,
      });
    });
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.lots.mutations.lifecycle.rejectLot, {
        lotId,
        reason: "Photos are too dark",
        submittedAt: null,
      });
    const [row] = await rowsFor(t, SELLER, "lotReturned");
    expect(row.snapshot?.reason).toBe("Photos are too dark");
    expect(row.message).toBe(
      "John Deere 8R was not approved: Photos are too dark"
    );
    expect(row.target).toEqual({ type: "lot", lotId });
  });

  it("tells the seller when the buyer is paid and when the payout is paid", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 0 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await closeAndSettle(t, world.auctionId);

    await t
      .withIdentity({ subject: BIDDER_A })
      .mutation(api.lotPayments.claimLotPaid, { lotId });
    const claimed = await rowsFor(t, ADMIN, "buyerPaymentClaimed");
    expect(claimed).toHaveLength(1);
    expect(claimed[0].message).toContain("Check the EFT for");

    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.lotPayments.confirmLotPayment, {
        paymentId: await paymentIdOf(t, lotId),
      });
    const paid = await rowsFor(t, SELLER, "buyerPaid");
    expect(paid).toHaveLength(1);
    expect(await rowsFor(t, BIDDER_A, "lotPaymentConfirmed")).toHaveLength(1);

    const today = new Date(Date.now() + 2 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.sellerPayouts.markPayoutPaid, {
        lotId,
        paidOn: today,
        reference: "EFT-7781",
      });
    const payout = await rowsFor(t, SELLER, "payoutPaid");
    expect(payout).toHaveLength(1);
    expect(payout[0].snapshot?.reference).toBe("EFT-7781");
    expect(payout[0].message).toContain("EFT-7781");
  });

  it("asks the admins to review a submitted lot, once per submission", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    if (!lot) throw new Error("The lot is missing.");
    await t.run(async (ctx: MutationCtx) => {
      const { notifyLotReviewRequested } =
        await import("./lots/mutations/lifecycle");
      await notifyLotReviewRequested(ctx, lot, 1_000);
      await notifyLotReviewRequested(ctx, lot, 1_000);
    });
    const rows = await rowsFor(t, ADMIN, "lotReviewRequested");
    expect(rows).toHaveLength(1);
    expect(rows[0].category).toBe("admin");
    expect(rows[0].target).toEqual({ type: "lotReview", lotId });
  });

  it("asks the admins to review an updated About text", async () => {
    const t = makeContext();
    await seedMarket(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("profiles", await profileIdOf(ctx, SELLER), {
        bio: "Old text",
      });
    });
    await t
      .withIdentity({ subject: SELLER })
      .mutation(api.users.updateMyProfile, { bio: "New text" });
    const rows = await rowsFor(t, ADMIN, "sellerBioReviewRequested");
    expect(rows).toHaveLength(1);
    expect(rows[0].target).toEqual({ type: "sellerBio", userId: SELLER });
  });

  it("tells the seller why their About text was not approved", async () => {
    const t = makeContext();
    await seedMarket(t);
    const submittedAt = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.patch("profiles", await profileIdOf(ctx, SELLER), {
        bioPending: "Dodgy claims",
        bioStatus: "pending",
        bioSubmittedAt: submittedAt,
      });
    });
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.sellerBios.rejectBio, {
        userId: SELLER,
        reason: "Remove the claims",
        bioSubmittedAt: submittedAt,
      });
    const rows = await rowsFor(t, SELLER, "sellerBioRejected");
    expect(rows).toHaveLength(1);
    expect(rows[0].message).toBe(
      "Your About text wasn't approved: Remove the claims"
    );
  });

  it("tells the admins about a buyer's deposit refund request", async () => {
    const t = makeContext();
    await seedMarket(t);
    const depositId = await t.run(
      async (ctx) => (await depositRowOf(ctx, BIDDER_A))._id
    );
    const row = await t.run(async (ctx) => {
      const deposit = await ctx.db.get("registrationDeposits", depositId);
      return deposit;
    });
    expect(row).not.toBeNull();
    await t.run(async (ctx: MutationCtx) => {
      const { notifyAdmins } = await import("./lib/notify");
      await notifyAdmins(ctx, {
        kind: "depositRefundRequested",
        target: { type: "deposit", depositId },
        snapshot: { reference: "AB-A", amount: 5000 },
        eventKey: `refund-requested:${depositId}:1`,
      });
    });
    const rows = await rowsFor(t, ADMIN, "depositRefundRequested");
    expect(rows).toHaveLength(1);
    expect(rows[0].message).toBe("Deposit AB-A (R 5 000) was requested back.");
  });

  it("tells the sellers their lot is approved and in a published sale, once", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
    if (!lot) throw new Error("The lot is missing.");
    await t.run(async (ctx: MutationCtx) => {
      const { notifyLotApprovedInSale } =
        await import("./auctions/mutations/assignment");
      await ctx.db.patch("auctions", world.auctionId, {
        title: "Showroom stock: fixed-price tractors and implements",
        seedId: "wbt:auction:listings",
      });
      const auction = await ctx.db.get("auctions", world.auctionId);
      if (!auction) throw new Error("The sale is missing.");
      await notifyLotApprovedInSale(ctx, lot, auction);
      await notifyLotApprovedInSale(ctx, lot, auction);
    });
    const rows = await rowsFor(t, SELLER, "lotApprovedInSale");
    expect(rows).toHaveLength(1);
    expect(rows[0].message).toBe("John Deere 8R is in Showroom stock auction.");
  });
});

describe("inbox authorisation and ordering", () => {
  it("projects only the exact legacy approval message for the original showroom auction", async () => {
    const t = makeContext();
    const showroom = await seedMarket(t);
    const legacyTitle = "Showroom stock: fixed-price tractors and implements";
    const originalMessage = `John Deere 8R is in ${legacyTitle}.`;
    const customMessage = `Please contact us about ${legacyTitle}.`;
    const reassignedLot = await createLot(t, showroom);
    const customLot = await createLot(t, showroom);
    const unrelatedLot = await createLot(t, showroom);

    const records = await t.run(async (ctx) => {
      const now = Date.now();
      const otherSale = await ctx.db.insert("auctions", {
        title: legacyTitle,
        status: "published",
        startTime: now - MINUTE,
        endTime: now + MINUTE,
        createdBy: SELLER,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch("auctions", showroom.auctionId, {
        seedId: "wbt:auction:listings",
        title: "Edited showroom catalogue",
      });
      await ctx.db.patch("lots", reassignedLot, {
        auctionId: otherSale,
        title: "Edited lot title",
      });
      const notice = (
        lotId: Id<"lots">,
        auctionId: Id<"auctions">,
        message: string
      ) =>
        ctx.db.insert("notifications", {
          recipientId: SELLER,
          type: "success",
          title: "Lot approved and in a sale",
          message,
          isRead: false,
          createdAt: now,
          kind: "lotApprovedInSale",
          category: "selling",
          target: { type: "lot", lotId },
          snapshot: { lotTitle: "John Deere 8R", saleName: legacyTitle },
          eventKey: `in-sale:${lotId}:${auctionId}`,
        });
      return {
        legacy: await notice(
          reassignedLot,
          showroom.auctionId,
          originalMessage
        ),
        custom: await notice(customLot, showroom.auctionId, customMessage),
        unrelated: await notice(unrelatedLot, otherSale, originalMessage),
      };
    });

    const args = {
      filter: "all" as const,
      paginationOpts: { numItems: 10, cursor: null },
    };
    const { page } = await t
      .withIdentity({ subject: SELLER })
      .query(api.notifications.listInbox, args);
    expect(page.find((notice) => notice._id === records.legacy)).toMatchObject({
      message: "John Deere 8R is in Showroom stock auction.",
      card: { title: "Edited lot title" },
      action: { label: "View listing" },
    });
    expect(page.find((notice) => notice._id === records.custom)?.message).toBe(
      customMessage
    );
    expect(
      page.find((notice) => notice._id === records.unrelated)?.message
    ).toBe(originalMessage);
    expect(
      await t.run((ctx) => ctx.db.get("notifications", records.legacy))
    ).toMatchObject({ message: originalMessage });
    expect(
      (
        await t
          .withIdentity({ subject: STRANGER })
          .query(api.notifications.listInbox, args)
      ).page
    ).toEqual([]);
  });

  // Inserts one personal row with a given kind and timestamp.
  async function insertRow(
    t: Ctx,
    recipientId: string,
    kind: "lotWon" | "reserveDecisionNeeded" | "depositRefundRequested",
    createdAt: number,
    isRead = false
  ): Promise<Id<"notifications">> {
    return await t.run(async (ctx: MutationCtx) => {
      const id = await ctx.db.insert("notifications", {
        recipientId,
        type: "info",
        title: "t",
        message: "m",
        link: "/x",
        isRead,
        createdAt,
        kind,
        category:
          kind === "lotWon"
            ? "bids"
            : kind === "reserveDecisionNeeded"
              ? "selling"
              : "admin",
        eventKey: `${kind}:${recipientId}:${String(createdAt)}:${String(Math.random())}`,
      });
      return id;
    });
  }

  it("returns nothing when signed out, and never another user's rows", async () => {
    const t = makeContext();
    await seedMarket(t);
    await insertRow(t, BIDDER_A, "lotWon", Date.now());
    const signedOut = await t.query(api.notifications.listInbox, {
      filter: "all",
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(signedOut.page).toHaveLength(0);
    const other = await t
      .withIdentity({ subject: BIDDER_B })
      .query(api.notifications.listInbox, {
        filter: "all",
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(other.page).toHaveLength(0);
    const owner = await t
      .withIdentity({ subject: BIDDER_A })
      .query(api.notifications.listInbox, {
        filter: "all",
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(owner.page).toHaveLength(1);
  });

  it("accepts the arguments usePaginatedQuery sends (id, endCursor)", async () => {
    const t = makeContext();
    await seedMarket(t);
    await insertRow(t, BIDDER_A, "lotWon", Date.now());
    const owner = t.withIdentity({ subject: BIDDER_A });
    const first = await owner.query(api.notifications.listInbox, {
      filter: "all",
      paginationOpts: { numItems: 20, cursor: null, id: 1 },
    });
    expect(first.page).toHaveLength(1);
    const next = await owner.query(api.notifications.listInbox, {
      filter: "all",
      paginationOpts: {
        numItems: 20,
        cursor: first.continueCursor,
        id: 1,
        endCursor: null,
      },
    });
    expect(next.page).toHaveLength(0);
  });

  it("serves admin-category rows to admins only", async () => {
    const t = makeContext();
    await seedMarket(t);
    await insertRow(t, ADMIN, "depositRefundRequested", Date.now());
    await insertRow(t, SELLER, "depositRefundRequested", Date.now());
    const admin = await t
      .withIdentity({ subject: ADMIN })
      .query(api.notifications.listInbox, {
        filter: "admin",
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(admin.page).toHaveLength(1);
    const seller = await t
      .withIdentity({ subject: SELLER })
      .query(api.notifications.listInbox, {
        filter: "admin",
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(seller.page).toHaveLength(0);
  });

  it("filters by category server-side", async () => {
    const t = makeContext();
    await seedMarket(t);
    const now = Date.now();
    await insertRow(t, SELLER, "reserveDecisionNeeded", now);
    await insertRow(t, SELLER, "lotWon", now - 1);
    const selling = await t
      .withIdentity({ subject: SELLER })
      .query(api.notifications.listInbox, {
        filter: "selling",
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(selling.page.map((row) => row.kind)).toEqual([
      "reserveDecisionNeeded",
    ]);
    const bids = await t
      .withIdentity({ subject: SELLER })
      .query(api.notifications.listInbox, {
        filter: "bids",
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(bids.page).toHaveLength(1);
  });

  it("pages through rows that share a timestamp without a duplicate or a miss", async () => {
    const t = makeContext();
    await seedMarket(t);
    const same = Date.now() - 5_000;
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      ids.push(await insertRow(t, BIDDER_A, "lotWon", same));
    }
    await insertRow(t, BIDDER_A, "lotWon", same - 1_000);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page++) {
      const result: {
        page: { _id: Id<"notifications"> }[];
        isDone: boolean;
        continueCursor: string;
      } = await t
        .withIdentity({ subject: BIDDER_A })
        .query(api.notifications.listInbox, {
          filter: "all",
          paginationOpts: { numItems: 3, cursor },
        });
      seen.push(...result.page.map((row) => row._id));
      if (result.isDone) break;
      cursor = result.continueCursor;
    }
    expect(seen).toHaveLength(8);
    expect(new Set(seen).size).toBe(8);
    for (const id of ids) expect(seen).toContain(id);
  });

  it("resolves a deleted lot to the removed state with its snapshot title", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await t.run(async (ctx: MutationCtx) => {
      await notify(ctx, {
        recipientId: BIDDER_A,
        kind: "outbid",
        target: { type: "lot", lotId },
        snapshot: { lotTitle: "John Deere 8R", amount: 10100 },
        eventKey: "outbid:gone",
      });
      await ctx.db.delete("lots", lotId);
    });
    const result = await t
      .withIdentity({ subject: BIDDER_A })
      .query(api.notifications.listInbox, {
        filter: "bids",
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(result.page[0].resolution).toBe("removed");
    expect(result.page[0].card?.title).toBe("John Deere 8R");
    expect(result.page[0].action).toEqual({
      label: "Browse sales",
      href: "/auctions",
    });
  });

  it("shows a live lot's current card and action, and withholds it from strangers", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { title: "Massey 455" });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await t.run(async (ctx: MutationCtx) => {
      await notify(ctx, {
        recipientId: BIDDER_A,
        kind: "outbid",
        target: { type: "lot", lotId },
        snapshot: { lotTitle: "Massey 455", amount: 10100 },
        eventKey: "outbid:live",
      });
      await notify(ctx, {
        recipientId: STRANGER,
        kind: "outbid",
        target: { type: "lot", lotId },
        snapshot: { lotTitle: "Massey 455", amount: 10100 },
        eventKey: "outbid:stranger",
      });
    });
    const owner = await t
      .withIdentity({ subject: BIDDER_A })
      .query(api.notifications.listInbox, {
        filter: "bids",
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(owner.page[0].resolution).toBe("current");
    expect(owner.page[0].card?.title).toBe("Massey 455");
    expect(owner.page[0].action).toEqual({
      label: "Bid again",
      href: `/auction/${lotId}?bid=next`,
    });
    const stranger = await t
      .withIdentity({ subject: STRANGER })
      .query(api.notifications.listInbox, {
        filter: "bids",
        paginationOpts: { numItems: 20, cursor: null },
      });
    // A public lot is open to any signed-in user, even one who never bid.
    expect(stranger.page[0].resolution).toBe("current");
    expect(stranger.page[0].card?.title).toBe("Massey 455");

    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { status: "pending_review" });
    });
    const hidden = await t
      .withIdentity({ subject: STRANGER })
      .query(api.notifications.listInbox, {
        filter: "bids",
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(hidden.page[0].resolution).toBe("withdrawn");
    expect(hidden.page[0].card?.title).toBeUndefined();
  });

  it("leaves legacy rows without a kind to open by their link", async () => {
    const t = makeContext();
    await seedMarket(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("notifications", {
        recipientId: BIDDER_A,
        type: "info",
        title: "Old",
        message: "Old row",
        link: "/dashboard/bids",
        isRead: false,
        createdAt: Date.now(),
      });
    });
    const result = await t
      .withIdentity({ subject: BIDDER_A })
      .query(api.notifications.listInbox, {
        filter: "all",
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(result.page[0].resolution).toBe("none");
    expect(result.page[0].link).toBe("/dashboard/bids");
    expect(result.page[0].action).toBeUndefined();
  });

  it("counts unread personal and eligible broadcast rows, bounded", async () => {
    const t = makeContext();
    await seedMarket(t);
    await insertRow(t, BIDDER_A, "lotWon", Date.now() - 2, false);
    await insertRow(t, BIDDER_A, "lotWon", Date.now() - 1, true);
    const broadcast = await t.run(async (ctx) =>
      ctx.db.insert("notifications", {
        recipientId: "all",
        type: "info",
        title: "News",
        message: "Hello",
        isRead: false,
        createdAt: Date.now() - 3,
      })
    );
    const before = await t
      .withIdentity({ subject: BIDDER_A })
      .query(api.notifications.getUnreadCount, {});
    expect(before).toEqual({ count: 2, capped: false });
    await t
      .withIdentity({ subject: BIDDER_A })
      .mutation(api.notifications.markAsRead, { notificationId: broadcast });
    const after = await t
      .withIdentity({ subject: BIDDER_A })
      .query(api.notifications.getUnreadCount, {});
    expect(after).toEqual({ count: 1, capped: false });

    for (let i = 0; i < 120; i++) {
      await insertRow(t, STRANGER, "lotWon", Date.now() - i);
    }
    const capped = await t
      .withIdentity({ subject: STRANGER })
      .query(api.notifications.getUnreadCount, {});
    expect(capped).toEqual({ count: 100, capped: true });
  });

  it("marks everything read as of the call, and leaves later rows unread", async () => {
    const t = makeContext();
    await seedMarket(t);
    await insertRow(t, BIDDER_A, "lotWon", Date.now() - 10);
    await insertRow(t, BIDDER_A, "lotWon", Date.now() + 60 * MINUTE);
    const broadcast = await t.run(async (ctx) =>
      ctx.db.insert("notifications", {
        recipientId: "all",
        type: "info",
        title: "News",
        message: "Hello",
        isRead: false,
        createdAt: Date.now() - 5,
      })
    );
    await t
      .withIdentity({ subject: BIDDER_A })
      .mutation(api.notifications.markAllRead, {});
    const rows = await rowsFor(t, BIDDER_A, "lotWon");
    expect(rows.map((row) => row.isRead).sort()).toEqual([false, true]);
    const receipts = await t.run(async (ctx) =>
      ctx.db
        .query("readReceipts")
        .withIndex("by_user_notification", (q) =>
          q.eq("userId", BIDDER_A).eq("notificationId", broadcast)
        )
        .unique()
    );
    expect(receipts).not.toBeNull();
  });

  it("marks a bounded batch per call and schedules the rest", async () => {
    const t = makeContext();
    await seedMarket(t);
    for (let i = 0; i < 1_100; i++) {
      await insertRow(t, STRANGER, "lotWon", Date.now() - 1_000 - i);
    }
    await t
      .withIdentity({ subject: STRANGER })
      .mutation(api.notifications.markAllRead, {});
    const unread = (await rowsFor(t, STRANGER, "lotWon")).filter(
      (row) => !row.isRead
    );
    expect(unread.length).toBeGreaterThan(0);
    expect(unread.length).toBeLessThan(1_100);
    await t.finishAllScheduledFunctions(() => undefined);
    const left = (await rowsFor(t, STRANGER, "lotWon")).filter(
      (row) => !row.isRead
    );
    expect(left).toHaveLength(0);
  });
});

// Inbox rows as the viewer sees them, newest first.
async function listAs(
  t: Ctx,
  subject: string,
  filter: "all" | "admin" = "all"
) {
  const result = await t
    .withIdentity({ subject })
    .query(api.notifications.listInbox, {
      filter,
      paginationOpts: { numItems: 50, cursor: null },
    });
  return result.page;
}

// The first row of a kind (and resolution, when given) in a page.
function rowOf(
  rows: Awaited<ReturnType<typeof listAs>>,
  kind: string,
  resolution?: string
) {
  const row = rows.find(
    (r) =>
      r.kind === kind &&
      (resolution === undefined || r.resolution === resolution)
  );
  if (!row)
    throw new Error(`No ${kind} row${resolution ? ` (${resolution})` : ""}`);
  return row;
}

// Runs the scheduled jobs that settlement queued (lost notices, pushes).
async function flushScheduled(t: Ctx) {
  vi.useFakeTimers();
  try {
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  } finally {
    vi.useRealTimers();
  }
}

describe("wording, links and resolution by target", () => {
  it("builds the default link of every kind, with and without a target", () => {
    const targets: (NotificationTarget | undefined)[] = [
      undefined,
      { type: "lot", lotId: "lot_1" as Id<"lots"> },
      {
        type: "payment",
        paymentId: "pay_1" as Id<"lotPayments">,
        lotId: "lot_1" as Id<"lots">,
      },
      {
        type: "payout",
        payoutId: "po_1" as Id<"sellerPayouts">,
        lotId: "lot_1" as Id<"lots">,
      },
      { type: "sale", auctionId: "auc_1" as Id<"auctions"> },
      { type: "supportTicket", ticketId: "tk_1" as Id<"supportTickets"> },
    ];
    for (const kind of NOTIFICATION_KINDS) {
      for (const target of targets) {
        expect(defaultLinkFor(kind, target)).toMatch(/^\//);
      }
    }
    expect(defaultLinkFor("payByReminder", undefined)).toBe(
      "/dashboard/bids?tab=won"
    );
    expect(defaultLinkFor("buyerPaid", undefined)).toBe("/dashboard/listings");
    expect(defaultLinkFor("saleOpening", undefined)).toBe("/auctions");
    expect(defaultLinkFor("supportReply", undefined)).toBe("/support");
  });

  it("writes the default wording for every kind, with the snapshot filled and empty", () => {
    const full = {
      lotTitle: "Case IH 7250",
      lotNumber: 7,
      amount: 105750,
      saleName: "Year End Sale",
      reason: "Photos are too dark",
      reference: "AB-1042",
      payBy: Date.UTC(2026, 11, 1, 9, 0),
      closesAt: Date.UTC(2026, 11, 1, 9, 0),
      dueLabel: "today" as const,
      subject: "Lost key",
    };
    for (const kind of NOTIFICATION_KINDS) {
      expect(defaultTextFor(kind, full).title.length).toBeGreaterThan(0);
      expect(defaultTextFor(kind, {}).message).toBeTypeOf("string");
    }
    expect(defaultTextFor("lotNotSold", { lotTitle: "X" }).message).toBe(
      "X was not sold."
    );
    expect(defaultTextFor("lotSold", { lotTitle: "X" }).message).toBe(
      "X sold for R\u00a00."
    );
    expect(defaultTextFor("saleOpening", {}).title).toBe("A sale is open");
    expect(defaultTextFor("lotApprovedInSale", {}).message).toBe(
      "This lot is in a sale."
    );
    expect(defaultTextFor("supportReply", {}).title).toBe(
      "AgriBid replied: your ticket"
    );
    expect(defaultTextFor("lotLost", {}).message).toBe("This lot sold.");
    expect(defaultTextFor("payoutPaid", {}).message).toBe(
      `We paid you ${formatRandToCent(0)} for This lot. Reference .`
    );
    expect(defaultTextFor("payByReminder", {}).title).toBe(
      "Payment due tomorrow"
    );
  });

  it("follows a payment from pay-now to collection details, and withholds it from a stranger", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 0 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await closeAndSettle(t, world.auctionId);
    const paymentId = await paymentIdOf(t, lotId);
    await t.run(async (ctx: MutationCtx) => {
      await notify(ctx, {
        recipientId: BIDDER_A,
        kind: "payByReminder",
        target: { type: "payment", paymentId, lotId },
        snapshot: { lotTitle: "John Deere 8R", amount: 1, payBy: Date.now() },
        eventKey: "pay-now",
      });
    });

    const buyerRow = async () =>
      rowOf(await listAs(t, BIDDER_A), "payByReminder");
    const oldNotice = await buyerRow();
    await t.run((ctx) =>
      ctx.db.patch("notifications", oldNotice._id, { link: "/dashboard/bids" })
    );
    const href = `/dashboard/bids?tab=won&lot=${lotId}`;
    expect((await buyerRow()).action).toEqual({
      label: "Pay now",
      href,
    });
    expect((await buyerRow()).card?.title).toBe("John Deere 8R");
    expect((await buyerRow()).link).toBe(href);
    expect(await listAs(t, STRANGER)).toHaveLength(0);

    await t
      .withIdentity({ subject: BIDDER_A })
      .mutation(api.lotPayments.claimLotPaid, { lotId });
    expect((await buyerRow()).action).toEqual({
      label: "Payment status",
      href,
    });

    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.lotPayments.confirmLotPayment, { paymentId });
    expect((await buyerRow()).action).toEqual({
      label: "Collection details",
      href,
    });

    await t.run(async (ctx: MutationCtx) => {
      await notify(ctx, {
        recipientId: ADMIN,
        kind: "buyerPaymentClaimed",
        target: { type: "payment", paymentId, lotId },
        snapshot: { reference: "AB-1" },
        eventKey: "admin-payment",
      });
    });
    const adminRow = rowOf(
      await listAs(t, ADMIN, "admin"),
      "buyerPaymentClaimed"
    );
    expect(adminRow.action).toEqual({
      label: "Check payment",
      href: "/admin/payments",
    });
    expect(adminRow.card?.title).toBe("John Deere 8R");
  });

  it.each(["You won this lot", "Payment received", "Payment due tomorrow"])(
    "routes the stored legacy payment notice %s to Won without a target",
    async (title) => {
      const t = makeContext();
      await seedMarket(t);
      await t.run((ctx) =>
        ctx.db.insert("notifications", {
          recipientId: BIDDER_A,
          type: "success",
          title,
          message: "Stored payment notice",
          link: "/dashboard/bids",
          isRead: false,
          createdAt: Date.now(),
        })
      );
      const [row] = await listAs(t, BIDDER_A);
      expect(row.link).toBe("/dashboard/bids?tab=won");
    }
  );

  it("falls back to Won for a removed payment and withholds a foreign payment", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 0 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await closeAndSettle(t, world.auctionId);
    const paymentId = await paymentIdOf(t, lotId);
    await t.run((ctx) =>
      notify(ctx, {
        recipientId: STRANGER,
        kind: "lotWon",
        target: { type: "payment", paymentId, lotId },
        eventKey: "foreign",
        push: false,
      })
    );
    const [foreign] = await listAs(t, STRANGER);
    expect(foreign).toMatchObject({ resolution: "withdrawn" });
    expect(foreign.link).toBeUndefined();
    expect(foreign.action).toBeUndefined();

    await t.run((ctx) => ctx.db.delete("lots", lotId));
    const missingLot = rowOf(await listAs(t, BIDDER_A), "lotWon");
    expect(missingLot.resolution).toBe("removed");
    expect(missingLot.action?.href).toBe("/dashboard/bids?tab=won");
    await t.run((ctx) => ctx.db.delete("lotPayments", paymentId));
    const removed = rowOf(await listAs(t, BIDDER_A), "lotWon");
    expect(removed.resolution).toBe("removed");
    expect(removed.action?.href).toBe("/dashboard/bids?tab=won");
    expect(removed.link).toBe("/dashboard/bids?tab=won");
  });

  it("resolves deposits, payouts, bios, reviews, sales and registration rows", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 0 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await closeAndSettle(t, world.auctionId);
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.lotPayments.confirmLotPayment, {
        paymentId: await paymentIdOf(t, lotId),
      });
    const payout = await t.run(async (ctx) =>
      ctx.db.query("sellerPayouts").first()
    );
    if (!payout) throw new Error("No payout for the sold lot");
    const depositId = (await t.run(async (ctx) => depositRowOf(ctx, BIDDER_A)))
      ._id;
    const goneDeposit = await t.run(async (ctx) => {
      const id = await ctx.db.insert("registrationDeposits", {
        userId: STRANGER,
        reference: "AB-GONE",
        status: "awaiting",
        amount: 5000,
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.delete("registrationDeposits", id);
      return id;
    });
    const goneLot = await createLot(t, world, {
      title: "Gone lot",
      lotNumber: 9,
    });
    await t.run(async (ctx) => {
      await ctx.db.delete("lots", goneLot);
    });
    const storedImage = await t.run(async (ctx) =>
      ctx.storage.store(new Blob(["photo"]))
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        images: { front: storedImage },
        status: "pending_review",
      });
    });

    const notifyAs = (
      recipientId: string,
      kind: NotificationKind,
      target: NotificationTarget,
      eventKey: string
    ) =>
      t.run(async (ctx: MutationCtx) => {
        await notify(ctx, {
          recipientId,
          kind,
          target,
          snapshot: { lotTitle: "Fallback title", saleName: "Fallback sale" },
          eventKey,
          push: false,
        });
      });
    await notifyAs(
      BIDDER_A,
      "depositRefundRequested",
      { type: "deposit", depositId },
      "case-deposit"
    );
    await notifyAs(
      BIDDER_A,
      "depositRefundRequested",
      { type: "deposit", depositId: goneDeposit },
      "case-gone"
    );
    await notifyAs(
      BIDDER_B,
      "depositRefundRequested",
      { type: "deposit", depositId },
      "case-other"
    );
    await notifyAs(
      SELLER,
      "payoutPaid",
      { type: "payout", payoutId: payout._id, lotId },
      "case-payout"
    );
    await notifyAs(
      SELLER,
      "sellerBioRejected",
      { type: "sellerBio", userId: SELLER },
      "case-bio-seller"
    );
    await notifyAs(
      ADMIN,
      "sellerBioRejected",
      { type: "sellerBio", userId: SELLER },
      "case-bio-admin"
    );
    await notifyAs(
      ADMIN,
      "lotReviewRequested",
      { type: "lotReview", lotId },
      "case-review"
    );
    await notifyAs(
      ADMIN,
      "lotReviewRequested",
      { type: "lotReview", lotId: goneLot },
      "case-review-gone"
    );
    await notifyAs(
      SELLER,
      "lotReviewRequested",
      { type: "lotReview", lotId },
      "case-review-seller"
    );
    await notifyAs(
      SELLER,
      "saleOpening",
      { type: "sale", auctionId: world.auctionId },
      "case-sale"
    );
    await notifyAs(
      SELLER,
      "registrationUpdate",
      { type: "registration" },
      "case-reg"
    );

    const buyerRows = await listAs(t, BIDDER_A);
    expect(
      rowOf(buyerRows, "depositRefundRequested", "current").action
    ).toEqual({
      label: "View deposit",
      href: "/account",
    });
    expect(
      rowOf(buyerRows, "depositRefundRequested", "removed").resolution
    ).toBe("removed");
    expect((await listAs(t, BIDDER_B))[0]).toMatchObject({
      resolution: "withdrawn",
      title: "Notice unavailable",
    });

    const sellerRows = await listAs(t, SELLER);
    expect(rowOf(sellerRows, "payoutPaid").action?.label).toBe("View payout");
    expect(rowOf(sellerRows, "sellerBioRejected").action).toBeUndefined();
    expect(rowOf(sellerRows, "saleOpening").action).toEqual({
      label: "View sale",
      href: `/auctions/${String(world.auctionId)}`,
    });
    expect(rowOf(sellerRows, "registrationUpdate").resolution).toBe("current");
    expect(sellerRows).toContainEqual(
      expect.objectContaining({
        resolution: "withdrawn",
        title: "Notice unavailable",
      })
    );

    const adminRows = await listAs(t, ADMIN);
    const review = rowOf(adminRows, "lotReviewRequested", "current");
    expect(review.action).toEqual({ label: "Review lot", href: "/admin/lots" });
    expect(review.card?.title).toBe("John Deere 8R");
    expect(review.card?.thumbnailUrl).toBeTruthy();
    expect(rowOf(adminRows, "lotReviewRequested", "removed").resolution).toBe(
      "removed"
    );
    expect(rowOf(adminRows, "sellerBioRejected").action).toEqual({
      label: "Review bio",
      href: "/admin/seller-bios",
    });
  });

  it("marks a reviewed lot as already reviewed and withholds reviews from sellers", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await t.run(async (ctx: MutationCtx) => {
      await notify(ctx, {
        recipientId: ADMIN,
        kind: "lotReviewRequested",
        target: { type: "lotReview", lotId },
        snapshot: { lotTitle: "John Deere 8R" },
        eventKey: "review-done",
      });
      await notify(ctx, {
        recipientId: SELLER,
        kind: "lotReviewRequested",
        target: { type: "lotReview", lotId },
        snapshot: { lotTitle: "John Deere 8R" },
        eventKey: "review-seller",
      });
    });
    const adminRows = await listAs(t, ADMIN);
    expect(adminRows[0].action?.label).toBe("Already reviewed");
    const sellerRows = await listAs(t, SELLER);
    expect(sellerRows[0].resolution).toBe("withdrawn");
  });
});

describe("sale-scoped keys and scheduled lost notices (fix round)", () => {
  it("sends the 48-hour decision notice again when a lot relists and closes below reserve", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 50_000 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await closeAndSettle(t, world.auctionId);
    expect(await rowsFor(t, SELLER, "reserveDecisionNeeded")).toHaveLength(1);

    // The seller does not decide in time, so the lot goes unsold in sale 1.
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        considerationDeadline: Date.now() - 1_000,
      });
    });
    await t.mutation(internal.auctions.internal.expireConsiderationLots, {});
    expect(await rowsFor(t, SELLER, "lotNotSold")).toHaveLength(1);

    // Relist in a second sale and close it below reserve again.
    const now = Date.now();
    const secondSale = await t.run(async (ctx) =>
      ctx.db.insert("auctions", {
        title: "Second sale",
        status: "published",
        startTime: now - 10 * MINUTE,
        endTime: now + 10 * MINUTE,
        createdBy: SELLER,
        createdAt: now,
        updatedAt: now,
      })
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, {
        status: "assigned",
        auctionId: secondSale,
        winnerId: undefined,
        considerationDeadline: undefined,
        settledAt: undefined,
      });
    });
    await placeBid(t, BIDDER_B, lotId, START_PRICE + MIN_INCREMENT);
    await closeAndSettle(t, secondSale);

    expect(await rowsFor(t, SELLER, "reserveDecisionNeeded")).toHaveLength(2);
  });

  it("delivers lost notices from a scheduled job, not inside settlement", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await placeBid(t, BIDDER_B, lotId, START_PRICE + MIN_INCREMENT);
    vi.useFakeTimers();
    try {
      await closeAndSettle(t, world.auctionId);

      expect(await rowsFor(t, BIDDER_A, "lotLost")).toHaveLength(0);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const lost = await rowsFor(t, BIDDER_A, "lotLost");
      expect(lost).toHaveLength(1);
      expect(lost[0].message).toContain("John Deere 8R");
      expect(await rowsFor(t, BIDDER_B, "lotLost")).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * Forces a lot to `unsold` as an admin, through the single-lot or bulk path.
 *
 * @param t - Test context
 * @param route - Which admin action to use
 * @param lotId - The lot to force
 */
async function forceUnsold(
  t: Ctx,
  route: "single" | "bulk",
  lotId: Id<"lots">
): Promise<void> {
  const admin = t.withIdentity({ subject: ADMIN });
  if (route === "single") {
    await admin.mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: { status: "unsold" },
    });
    return;
  }
  await admin.mutation(api.auctions.bulkUpdateLots, {
    lotIds: [lotId],
    updates: { status: "unsold" },
  });
}

describe("final lot notices", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(DAY_TIME);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(["sold", "unsold"] as const)(
    "notifies watchers when an admin closes a lot early as %s",
    async (outcome) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world);
      if (outcome === "sold") {
        await placeBid(t, BIDDER_B, lotId, START_PRICE);
        await placeBid(t, BIDDER_A, lotId, START_PRICE + MIN_INCREMENT);
      }
      for (const subject of [STRANGER, SELLER, BIDDER_A]) {
        // Bidding automatically watches the lot.
        if (subject === BIDDER_A && outcome === "sold") continue;
        await t
          .withIdentity({ subject })
          .mutation(api.watchlist.toggleWatchlist, { lotId });
      }

      const result = await t
        .withIdentity({ subject: ADMIN })
        .mutation(api.auctions.closeLotEarly, { lotId });
      expect(result.finalStatus).toBe(outcome);
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      const kind = outcome === "sold" ? "watchedLotSold" : "watchedLotNotSold";
      const [notice] = await rowsFor(t, STRANGER, kind);
      expect(notice).toBeDefined();
      expect(notice.message).toBe(
        outcome === "sold"
          ? "John Deere 8R sold."
          : "John Deere 8R did not sell."
      );
      expect(notice.snapshot).toEqual({
        lotTitle: "John Deere 8R",
        lotNumber: 4,
      });
      expect(await rowsFor(t, SELLER, kind)).toHaveLength(0);
      if (outcome === "sold") {
        expect(await rowsFor(t, SELLER, "lotSold")).toHaveLength(1);
        expect(await rowsFor(t, BIDDER_A, "lotWon")).toHaveLength(1);
        expect(await rowsFor(t, BIDDER_A, kind)).toHaveLength(0);
        expect(await rowsFor(t, BIDDER_B, "lotLost")).toHaveLength(1);
        expect(await rowsFor(t, BIDDER_B, kind)).toHaveLength(0);
      }
    }
  );

  it.each(["accept", "decline", "expire"] as const)(
    "notifies bidders and watchers after the consideration %s",
    async (decision) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world, { reservePrice: 50_000 });
      await placeBid(t, BIDDER_B, lotId, START_PRICE);
      const amount = START_PRICE + MIN_INCREMENT;
      await placeBid(t, BIDDER_A, lotId, amount);
      await t
        .withIdentity({ subject: STRANGER })
        .mutation(api.watchlist.toggleWatchlist, { lotId });
      await closeAndSettle(t, world.auctionId);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await rowsFor(t, STRANGER, "watchedLotNotSold")).toHaveLength(0);
      expect(await rowsFor(t, STRANGER, "watchedLotSold")).toHaveLength(0);
      expect(await rowsFor(t, BIDDER_B, "bidNotSold")).toHaveLength(0);

      const seller = t.withIdentity({ subject: SELLER });
      if (decision === "accept") {
        await seller.mutation(api.auctions.acceptTopBid, {
          lotId,
          expectedAmount: amount,
        });
      } else if (decision === "decline") {
        await seller.mutation(api.auctions.declineTopBid, { lotId });
      } else {
        vi.setSystemTime(DAY_TIME + 48 * 60 * MINUTE);
        await t.mutation(
          internal.auctions.internal.expireConsiderationLots,
          {}
        );
      }
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      if (decision === "accept") {
        expect(await rowsFor(t, BIDDER_A, "lotWon")).toHaveLength(1);
        expect(await rowsFor(t, BIDDER_B, "lotLost")).toHaveLength(1);
        expect(await rowsFor(t, STRANGER, "watchedLotSold")).toHaveLength(1);
      } else {
        expect(await rowsFor(t, SELLER, "lotNotSold")).toHaveLength(1);
        for (const bidder of [BIDDER_A, BIDDER_B]) {
          const notices = await rowsFor(t, bidder, "bidNotSold");
          expect(notices).toHaveLength(1);
          expect(notices[0].snapshot?.reason).toBe(
            decision === "expire"
              ? "the seller's 48 hours to decide passed"
              : "the top bid was not accepted"
          );
          expect(await rowsFor(t, bidder, "watchedLotNotSold")).toHaveLength(0);
        }
        const inbox = await listAs(t, STRANGER);
        expect(rowOf(inbox, "watchedLotNotSold").message).toBe(
          "John Deere 8R did not sell."
        );
        await t.run(async (ctx) => {
          await ctx.db.patch("lots", lotId, { status: "approved" });
        });
        const withdrawn = (await listAs(t, STRANGER))[0];
        expect(withdrawn).toMatchObject({
          resolution: "withdrawn",
          title: "Notice unavailable",
          message: "This notice is no longer available.",
        });
        expect(withdrawn).not.toHaveProperty("link");
        expect(withdrawn).not.toHaveProperty("target");
        expect(withdrawn).not.toHaveProperty("snapshot");
        expect(withdrawn).not.toHaveProperty("card");
        expect(withdrawn).not.toHaveProperty("action");
        expect(withdrawn).not.toHaveProperty("kind");
        await t.run(async (ctx) => {
          await ctx.db.delete("lots", lotId);
        });
        expect(
          rowOf(await listAs(t, STRANGER), "watchedLotNotSold").resolution
        ).toBe("removed");
      }
    }
  );

  it.each([false, true])(
    "uses only current-sale bids after relisting (new bid = %s)",
    async (newBid) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world, { reservePrice: 50_000 });
      await placeBid(t, BIDDER_A, lotId, 30_000);
      await closeAndSettle(t, world.auctionId);
      const seller = t.withIdentity({ subject: SELLER });
      await seller.mutation(api.auctions.declineTopBid, { lotId });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await rowsFor(t, BIDDER_A, "bidNotSold")).toHaveLength(1);

      // The second sale can overlap the first. Its start time alone cannot
      // distinguish the bids from before this lot was assigned.
      vi.setSystemTime(DAY_TIME + MINUTE);
      const auctionId = await t.run(async (ctx) =>
        ctx.db.insert("auctions", {
          title: "Second sale",
          status: "draft",
          startTime: DAY_TIME - MINUTE,
          endTime: DAY_TIME + 10 * MINUTE,
          createdBy: ADMIN,
          createdAt: DAY_TIME - MINUTE,
          updatedAt: Date.now(),
        })
      );
      const admin = t.withIdentity({ subject: ADMIN });
      await admin.mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "approved" },
      });
      await admin.mutation(
        api.auctions.mutations.assignment.assignLotToAuction,
        { lotId, auctionId }
      );
      await t.run(async (ctx) => {
        await ctx.db.patch("auctions", auctionId, { status: "published" });
      });
      if (newBid) {
        await admin.mutation(api.auctions.adminUpdateLot, {
          lotId,
          updates: { currentPrice: START_PRICE },
        });
        await placeBid(t, BIDDER_B, lotId, START_PRICE + MIN_INCREMENT);
      }
      await closeAndSettle(t, auctionId);
      const closed = await t.run(async (ctx) => ctx.db.get("lots", lotId));
      if (closed?.status === "under_consideration") {
        await seller.mutation(api.auctions.declineTopBid, { lotId });
      }
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      expect(closed?.status).toBe(newBid ? "under_consideration" : "unsold");
      if (newBid) {
        expect(closed).toMatchObject({
          winnerId: BIDDER_B,
          currentPrice: START_PRICE + MIN_INCREMENT,
        });
      }
      expect(await rowsFor(t, BIDDER_A, "bidNotSold")).toHaveLength(1);
      expect(await rowsFor(t, BIDDER_A, "watchedLotNotSold")).toHaveLength(1);
      expect(await rowsFor(t, BIDDER_B, "bidNotSold")).toHaveLength(
        newBid ? 1 : 0
      );
    }
  );

  it.each([true, false])(
    "does not sell a legacy overlapping relist with only a prior bid (assignment audit = %s)",
    async (withAssignmentAudit) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world, { reservePrice: 50_000 });
      await placeBid(t, BIDDER_A, lotId, START_PRICE);
      const seller = t.withIdentity({ subject: SELLER });
      const admin = t.withIdentity({ subject: ADMIN });
      await admin.mutation(api.auctions.closeLotEarly, { lotId });
      await seller.mutation(api.auctions.declineTopBid, { lotId });
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      vi.setSystemTime(DAY_TIME + MINUTE);
      const auctionId = await t.run(async (ctx) =>
        ctx.db.insert("auctions", {
          title: "Overlapping sale",
          status: "draft",
          startTime: DAY_TIME - MINUTE,
          endTime: DAY_TIME + 10 * MINUTE,
          createdBy: ADMIN,
          createdAt: DAY_TIME - MINUTE,
          updatedAt: Date.now(),
        })
      );
      await admin.mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "approved" },
      });
      await admin.mutation(
        api.auctions.mutations.assignment.assignLotToAuction,
        {
          lotId,
          auctionId,
        }
      );
      vi.setSystemTime(DAY_TIME + 2 * MINUTE);
      await t.run(async (ctx) => {
        await ctx.db.patch("auctions", auctionId, { status: "published" });
        if (!withAssignmentAudit) {
          const audit = await ctx.db
            .query("auditLogs")
            .withIndex("by_action_and_targetId_and_details", (q) =>
              q.eq("action", "ADD_SALE_LOT").eq("targetId", auctionId)
            )
            .first();
          if (!audit) throw new Error("Expected the assignment audit");
          await ctx.db.delete("auditLogs", audit._id);
        }
        // An older deployment had entered consideration using the historic bid.
        await ctx.db.patch("lots", lotId, {
          saleAssignedAt: undefined,
          status: "under_consideration",
          considerationDeadline: DAY_TIME + 48 * 60 * MINUTE,
          settledAt: Date.now(),
          winnerId: BIDDER_A,
        });
      });

      await expect(
        seller.mutation(api.auctions.acceptTopBid, {
          lotId,
          expectedAmount: START_PRICE,
        })
      ).rejects.toThrow(/no valid bid left/i);
      await seller.mutation(api.auctions.declineTopBid, { lotId });
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      expect(
        await t.run(async (ctx) => ctx.db.query("lotPayments").first())
      ).toBeNull();
      const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
      expect(lot?.status).toBe("unsold");
      expect(lot?.winnerId).toBeUndefined();
      expect(await rowsFor(t, BIDDER_A, "bidNotSold")).toHaveLength(1);
      expect(await rowsFor(t, BIDDER_A, "watchedLotNotSold")).toHaveLength(1);
    }
  );

  it.each(["scheduled", "manual"] as const)(
    "puts an auditless legacy relist with a prior proxy bid into review (%s)",
    async (entry) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world);
      await t.run(async (ctx) => {
        await ctx.db.insert("bids", {
          lotId,
          bidderId: BIDDER_A,
          amount: 30_000,
          timestamp: DAY_TIME + 1,
          status: "valid",
        });
        await ctx.db.patch("lots", lotId, {
          settledAt: DAY_TIME,
          winnerId: BIDDER_A,
        });
      });
      vi.setSystemTime(DAY_TIME + MINUTE);
      if (entry === "scheduled") await closeAndSettle(t, world.auctionId);
      else
        await t
          .withIdentity({ subject: ADMIN })
          .mutation(api.auctions.closeLotEarly, { lotId });
      const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
      expect(lot).toMatchObject({ status: "pending_review" });
      expect(lot?.winnerId).toBeUndefined();
      expect(
        await t.run(async (ctx) => ctx.db.query("lotPayments").first())
      ).toBeNull();
    }
  );

  it("ranks a legacy bid committed in the same millisecond as the assignment audit", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId,
        bidderId: BIDDER_A,
        amount: 30_000,
        timestamp: DAY_TIME + 1,
      });
      await ctx.db.insert("auditLogs", {
        adminId: ADMIN,
        action: "ADD_SALE_LOT",
        targetId: world.auctionId,
        details: JSON.stringify({ lotId, lotNumber: 4 }),
        timestamp: DAY_TIME,
      });
      await ctx.db.insert("bids", {
        lotId,
        bidderId: BIDDER_B,
        amount: START_PRICE,
        timestamp: DAY_TIME,
      });
      await ctx.db.patch("lots", lotId, { settledAt: DAY_TIME });
    });
    vi.setSystemTime(DAY_TIME + MINUTE);
    await closeAndSettle(t, world.auctionId);
    expect(
      await t.run(async (ctx) => ctx.db.query("lotPayments").first())
    ).toMatchObject({ buyerId: BIDDER_B, bid: START_PRICE });
  });

  it.each(["scheduled", "container", "seller"] as const)(
    "isolates a 201-bid legacy relist so the other lot and sale close (%s)",
    async (entry) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const relist = await createLot(t, world);
      const normal = await createLot(t, world, { lotNumber: 5 });
      await t.run(async (ctx) => {
        await ctx.db.insert("bids", {
          lotId: relist,
          bidderId: BIDDER_A,
          amount: 50_000,
          timestamp: DAY_TIME - 1,
        });
        await ctx.db.insert("auditLogs", {
          adminId: ADMIN,
          action: "ADD_SALE_LOT",
          targetId: world.auctionId,
          details: JSON.stringify({ lotId: relist, lotNumber: 4 }),
          timestamp: DAY_TIME,
        });
        for (let i = 0; i < 201; i++) {
          await ctx.db.insert("bids", {
            lotId: relist,
            bidderId: BIDDER_A,
            amount: START_PRICE + i,
            timestamp: DAY_TIME + i,
          });
        }
        if (entry === "seller") {
          await ctx.db.patch("lots", relist, {
            status: "under_consideration",
            winnerId: BIDDER_A,
            considerationDeadline: DAY_TIME + 60 * MINUTE,
          });
        }
      });
      await placeBid(t, BIDDER_B, normal, START_PRICE);
      vi.setSystemTime(DAY_TIME + MINUTE);
      if (entry === "seller") {
        await expect(
          t
            .withIdentity({ subject: SELLER })
            .mutation(api.auctions.acceptTopBid, {
              lotId: relist,
              expectedAmount: START_PRICE + 200,
            })
        ).resolves.toEqual({ status: "pending_review", expired: false });
      }
      if (entry === "container") {
        await t
          .withIdentity({ subject: ADMIN })
          .mutation(api.auctions.mutations.adminCrud.closeAuctionContainer, {
            auctionId: world.auctionId,
          });
      } else {
        await closeAndSettle(t, world.auctionId);
      }
      const state = await t.run(async (ctx) => ({
        review: await ctx.db.get("lots", relist),
        sold: await ctx.db.get("lots", normal),
        sale: await ctx.db.get("auctions", world.auctionId),
        payments: await ctx.db.query("lotPayments").collect(),
        audit: await ctx.db
          .query("auditLogs")
          .withIndex("by_action_and_targetId_and_details", (q) =>
            q.eq("action", "LOT_SETTLEMENT_REVIEW").eq("targetId", relist)
          )
          .first(),
      }));
      expect(state.review).toMatchObject({ status: "pending_review" });
      expect(state.review?.winnerId).toBeUndefined();
      expect(state.review?.auctionId).toBeUndefined();
      expect(state.sold).toMatchObject({ status: "sold", winnerId: BIDDER_B });
      expect(state.sale?.status).toBe("closed");
      expect(state.payments.map((payment) => payment.lotId)).toEqual([normal]);
      expect(state.audit?.details).toContain("too many bids");
    }
  );

  it.each(["public history", "admin history", "admin monitor"] as const)(
    "keeps marked bids out of the strict response metadata (%s)",
    async (entry) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world);
      await t.run(async (ctx) =>
        ctx.db.patch("lots", lotId, { saleAssignedAt: DAY_TIME })
      );
      await placeBid(t, BIDDER_A, lotId, START_PRICE);
      const paginationOpts = { numItems: 10, cursor: null };
      const admin = t.withIdentity({ subject: ADMIN });
      const result =
        entry === "admin monitor"
          ? await admin.query(api.admin.getRecentBids, { paginationOpts })
          : await (entry === "admin history" ? admin : t).query(
              api.auctions.getLotBids,
              { lotId, paginationOpts }
            );
      expect(result.page).toHaveLength(1);
      expect(result.page[0]).toMatchObject({
        lotId,
        amount: START_PRICE,
        status: "valid",
      });
      expect(result.page[0]).not.toHaveProperty("saleAssignedAt");
      if (entry === "public history")
        expect(result.page[0]).not.toHaveProperty("bidderId");
      else expect(result.page[0]).toHaveProperty("bidderId", BIDDER_A);
    }
  );

  it("delivers a second outcome after re-adding a lot to the same published sale", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 50_000 });
    await t.run(async (ctx) => {
      await ctx.db.insert("settings", {
        key: "min_photos_per_lot",
        value: 1,
        updatedAt: Date.now(),
      });
      const front = await ctx.storage.store(
        new Blob(["fixture"], { type: "image/jpeg" })
      );
      await ctx.db.patch("lots", lotId, {
        images: { front, additional: [] },
        province: "western_cape",
        collectionAddress: "fixture",
      });
    });
    await t
      .withIdentity({ subject: BIDDER_B })
      .mutation(api.watchlist.toggleWatchlist, { lotId });
    const admin = t.withIdentity({ subject: ADMIN });
    const seller = t.withIdentity({ subject: SELLER });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await admin.mutation(api.auctions.closeLotEarly, { lotId });
    await seller.mutation(api.auctions.declineTopBid, { lotId });
    // Leave both rounds' jobs queued until the same-millisecond re-add closes.
    await admin.mutation(api.auctions.adminUpdateLot, {
      lotId,
      updates: { status: "approved" },
    });
    await admin.mutation(
      api.auctions.mutations.assignment.addLotToPublishedSale,
      { lotId, auctionId: world.auctionId }
    );
    await placeBid(t, BIDDER_B, lotId, START_PRICE + MIN_INCREMENT);
    await admin.mutation(api.auctions.closeLotEarly, { lotId });
    await seller.mutation(api.auctions.declineTopBid, { lotId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await rowsFor(t, BIDDER_B, "bidNotSold")).toHaveLength(1);
    expect(await rowsFor(t, BIDDER_B, "watchedLotNotSold")).toHaveLength(1);
    expect(await rowsFor(t, BIDDER_A, "bidNotSold")).toHaveLength(1);
    expect(await rowsFor(t, SELLER, "lotNotSold")).toHaveLength(2);
  });

  it.each([false, true])(
    "notifies a proxy bid at the settlement millisecond (marked = %s)",
    async (marked) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world);
      if (marked) {
        await t.run(async (ctx) => {
          await ctx.db.patch("lots", lotId, { saleAssignedAt: DAY_TIME });
        });
      }
      await placeBid(t, BIDDER_A, lotId, START_PRICE, 50_000);
      const admin = t.withIdentity({ subject: ADMIN });
      const bid = await t.run(async (ctx) => ctx.db.query("bids").first());
      if (!bid) throw new Error("Expected first bid");
      await admin.mutation(api.admin.mutations.voidBid, {
        bidId: bid._id,
        reason: "Void the manual bid",
      });
      await placeBid(t, BIDDER_B, lotId, START_PRICE + MIN_INCREMENT);
      expect(
        await t.run(async (ctx) => ctx.db.query("bids").order("desc").first())
      ).toMatchObject({ bidderId: BIDDER_A, timestamp: DAY_TIME + 1 });

      await admin.mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "unsold" },
      });
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      expect(await rowsFor(t, BIDDER_A, "bidNotSold")).toHaveLength(1);
      expect(await rowsFor(t, BIDDER_A, "watchedLotNotSold")).toHaveLength(0);
    }
  );

  it.each(["single", "bulk"] as const)(
    "delivers an admin End Unsold outcome (%s)",
    async (entry) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world);
      await placeBid(t, BIDDER_A, lotId, START_PRICE);
      await t
        .withIdentity({ subject: STRANGER })
        .mutation(api.watchlist.toggleWatchlist, { lotId });
      const admin = t.withIdentity({ subject: ADMIN });
      const updates = { status: "unsold" } as const;
      if (entry === "single") {
        await admin.mutation(api.auctions.adminUpdateLot, { lotId, updates });
      } else {
        const result = await admin.mutation(api.auctions.bulkUpdateLots, {
          lotIds: [lotId],
          updates,
        });
        expect(result.updated).toEqual([lotId]);
      }
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      expect(await rowsFor(t, STRANGER, "watchedLotNotSold")).toHaveLength(1);
      expect(await rowsFor(t, BIDDER_A, "bidNotSold")).toHaveLength(1);
      expect(await rowsFor(t, BIDDER_A, "watchedLotNotSold")).toHaveLength(0);
      expect(
        await t.run(async (ctx) => ctx.db.get("lots", lotId))
      ).toMatchObject({ status: "unsold", settledAt: DAY_TIME });
    }
  );

  it("notifies watchers after End Unsold when legacy bidders cannot be verified", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        lotId,
        bidderId: BIDDER_A,
        amount: START_PRICE,
        timestamp: DAY_TIME + 1,
      });
      await ctx.db.patch("lots", lotId, { settledAt: DAY_TIME });
    });
    await t
      .withIdentity({ subject: STRANGER })
      .mutation(api.watchlist.toggleWatchlist, { lotId });
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.auctions.adminUpdateLot, {
        lotId,
        updates: { status: "unsold" },
      });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await rowsFor(t, STRANGER, "watchedLotNotSold")).toHaveLength(1);
    expect(await rowsFor(t, BIDDER_A, "bidNotSold")).toHaveLength(0);
  });

  it.each(["single", "bulk"] as const)(
    "still notifies after End Unsold forced on an assigned lot (%s)",
    async (route) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world);
      await placeBid(t, BIDDER_A, lotId, START_PRICE);
      await t
        .withIdentity({ subject: STRANGER })
        .mutation(api.watchlist.toggleWatchlist, { lotId });

      await forceUnsold(t, route, lotId);
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      expect(await rowsFor(t, STRANGER, "watchedLotNotSold")).toHaveLength(1);
      expect(await rowsFor(t, BIDDER_A, "bidNotSold")).toHaveLength(1);
    }
  );

  it.each(["single", "bulk"] as const)(
    "does not re-notify when End Unsold is forced on an out-of-sale lot with a stale settle marker (%s)",
    async (route) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world);
      await placeBid(t, BIDDER_A, lotId, START_PRICE);
      await t
        .withIdentity({ subject: STRANGER })
        .mutation(api.watchlist.toggleWatchlist, { lotId });
      // The lot has left its sale. Its settle marker is left over from that sale.
      await t.run(async (ctx) => {
        await ctx.db.patch("lots", lotId, {
          status: "approved",
          auctionId: undefined,
          lotNumber: undefined,
          settledAt: DAY_TIME,
        });
      });

      await forceUnsold(t, route, lotId);
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      const lot = await t.run(async (ctx) => ctx.db.get("lots", lotId));
      expect(lot?.status).toBe("unsold");
      expect(await rowsFor(t, STRANGER, "watchedLotNotSold")).toHaveLength(0);
      expect(await rowsFor(t, BIDDER_A, "bidNotSold")).toHaveLength(0);
    }
  );

  it("treats a bidder whose last valid bid is voided as a watcher", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 50_000 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await t
      .withIdentity({ subject: STRANGER })
      .mutation(api.watchlist.toggleWatchlist, { lotId });
    await closeAndSettle(t, world.auctionId);
    const bid = await t.run(async (ctx) => ctx.db.query("bids").first());
    if (!bid) throw new Error("Expected a bid to void");
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.mutations.voidBid, {
        bidId: bid._id,
        reason: "Duplicate bid",
      });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await rowsFor(t, BIDDER_A, "bidNotSold")).toHaveLength(0);
    expect(await rowsFor(t, BIDDER_A, "watchedLotNotSold")).toHaveLength(1);
    expect(await rowsFor(t, STRANGER, "watchedLotNotSold")).toHaveLength(1);
    expect(await rowsFor(t, SELLER, "lotNotSold")).toHaveLength(1);
  });

  it("commits all inbox pages when push settings fail", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await setWatchAlertSetting(t, true);
    await setWatchAlertSetting(t, true);
    await t.run(async (ctx) => {
      await ctx.db.insert("watchlist", { lotId, userId: STRANGER });
      for (let i = 0; i < 100; i++) {
        await ctx.db.insert("watchlist", {
          lotId,
          userId: `watcher-${String(i)}`,
        });
      }
    });
    await subscribe(t, STRANGER);
    await closeAndSettle(t, world.auctionId);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const notices = (await allRows(t)).filter(
      (row) => row.kind === "watchedLotNotSold"
    );
    expect(notices).toHaveLength(101);
    expect(await queuedPushes(t)).toHaveLength(0);
  });

  it("skips push when a subscription outlives its profile", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await setWatchAlertSetting(t, true);
    await t
      .withIdentity({ subject: STRANGER })
      .mutation(api.watchlist.toggleWatchlist, { lotId });
    await subscribe(t, STRANGER);
    await t.run(async (ctx) => {
      await ctx.db.delete("profiles", await profileIdOf(ctx, STRANGER));
    });
    await closeAndSettle(t, world.auctionId);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await rowsFor(t, STRANGER, "watchedLotNotSold")).toHaveLength(1);
    expect(await queuedPushes(t)).toHaveLength(0);
  });

  it.each([false, true])(
    "delivers beyond the first pages and the old 500-bid cap (marked = %s)",
    async (marked) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world);
      const saleAssignedAt = marked ? DAY_TIME - 1_000 : undefined;
      await t.run(async (ctx) => {
        await ctx.db.patch("lots", lotId, { saleAssignedAt });
      });
      await placeBid(t, BIDDER_A, lotId, START_PRICE + MIN_INCREMENT);
      await t.run(async (ctx) => {
        for (let i = 0; i < 505; i++) {
          await ctx.db.insert("bids", {
            lotId,
            bidderId: i === 504 ? BIDDER_B : `bidder-${String(i % 100)}`,
            amount: START_PRICE,
            timestamp: DAY_TIME - 1_000 + i,
            saleAssignedAt,
            status: marked ? "valid" : undefined,
          });
        }
        for (let i = 0; i < 105; i++) {
          await ctx.db.insert("watchlist", {
            lotId,
            userId: `watcher-${String(i)}`,
          });
        }
        await ctx.db.insert("watchlist", { lotId, userId: BIDDER_B });
        await ctx.db.insert("bids", {
          lotId,
          bidderId: STRANGER,
          amount: START_PRICE,
          timestamp: DAY_TIME,
          saleAssignedAt,
          status: "voided",
        });
        await ctx.db.insert("watchlist", { lotId, userId: STRANGER });
      });

      await closeAndSettle(t, world.auctionId);
      expect(await rowsFor(t, BIDDER_B, "lotLost")).toHaveLength(0);
      vi.setSystemTime(DAY_TIME + 10);
      await t
        .withIdentity({ subject: ADMIN })
        .mutation(api.watchlist.toggleWatchlist, { lotId });
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      const rows = await allRows(t);
      expect(rows.filter((row) => row.kind === "lotLost")).toHaveLength(101);
      expect(await rowsFor(t, BIDDER_B, "lotLost")).toHaveLength(1);
      expect(await rowsFor(t, BIDDER_B, "watchedLotSold")).toHaveLength(0);
      expect(await rowsFor(t, STRANGER, "lotLost")).toHaveLength(0);
      expect(await rowsFor(t, STRANGER, "watchedLotSold")).toHaveLength(1);
      expect(rows.filter((row) => row.kind === "watchedLotSold")).toHaveLength(
        106
      );
      expect(await rowsFor(t, "watcher-104", "watchedLotSold")).toHaveLength(1);
      expect(await rowsFor(t, ADMIN, "watchedLotSold")).toHaveLength(0);
    }
  );

  it("replays a queued sale without duplicating notices or exposing a hidden price", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await placeBid(t, BIDDER_B, lotId, START_PRICE);
    const amount = START_PRICE + MIN_INCREMENT;
    await placeBid(t, BIDDER_A, lotId, amount);
    await t
      .withIdentity({ subject: STRANGER })
      .mutation(api.watchlist.toggleWatchlist, { lotId });
    await subscribe(t, STRANGER);
    await setWatchAlertSetting(t, true);
    await closeAndSettle(t, world.auctionId);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { hiddenByFlags: true });
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const [lost] = await rowsFor(t, BIDDER_B, "lotLost");
    expect(lost).toBeDefined();
    expect(lost.snapshot).toEqual({ lotTitle: "John Deere 8R", lotNumber: 4 });
    expect(lost.message).toBe("John Deere 8R sold.");

    // A pre-deploy job can safely replay the same sale through the new worker.
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { hiddenByFlags: false });
    });
    await t.mutation(internal.auctions.internal.notifyLotLost, {
      lotId,
      auctionId: world.auctionId,
      winnerId: BIDDER_A,
      amount,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await rowsFor(t, BIDDER_B, "lotLost")).toEqual([lost]);
    expect(await rowsFor(t, STRANGER, "watchedLotSold")).toHaveLength(1);
    expect(await queuedPushes(t)).toHaveLength(0);
  });

  it.each([false, true])(
    "only flushes the held result for the same settlement (relisted = %s)",
    async (relisted) => {
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world);
      await t
        .withIdentity({ subject: STRANGER })
        .mutation(api.watchlist.toggleWatchlist, { lotId });
      await subscribe(t, STRANGER);
      await setWatchAlertSetting(t, true);
      await t.run(async (ctx) => {
        await notify(ctx, {
          recipientId: STRANGER,
          kind: "watchedLotClosing",
          target: { type: "lot", lotId },
          snapshot: { lotTitle: "John Deere 8R", closesAt: DAY_TIME },
          eventKey: "closing-soon",
        });
      });
      await closeAndSettle(t, world.auctionId);
      // Step through the immediate jobs without running the 30-minute flush.
      await vi.advanceTimersByTimeAsync(10);
      await t.finishInProgressScheduledFunctions();
      expect(await queuedPushes(t)).toHaveLength(1);
      expect(await rowsFor(t, STRANGER, "watchedLotNotSold")).toHaveLength(1);

      if (relisted) {
        await t.run(async (ctx) => {
          await ctx.db.patch("lots", lotId, { settledAt: DAY_TIME + MINUTE });
        });
      }
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const pushes = await queuedPushes(t);
      expect(pushes).toHaveLength(relisted ? 1 : 2);
      expect(
        pushes.some((push) => push.body === "John Deere 8R did not sell.")
      ).toBe(!relisted);
    }
  );

  it.each([
    { hour: 18, enabled: true, pushes: 1 },
    { hour: 18, enabled: false, pushes: 0 },
    { hour: 19, enabled: true, pushes: 0 },
    { hour: 4, enabled: true, pushes: 1 },
    { hour: 18, enabled: true, paused: true, pushes: 0 },
    { hour: 18, enabled: undefined, legacyOff: true, pushes: 0 },
  ])(
    "applies watched-lot push settings and SAST quiet hours (%j)",
    async ({ hour, enabled, paused, legacyOff, pushes }) => {
      vi.setSystemTime(Date.UTC(2026, 11, 9, hour));
      const t = makeContext();
      const world = await seedMarket(t);
      const lotId = await createLot(t, world);
      await t
        .withIdentity({ subject: STRANGER })
        .mutation(api.watchlist.toggleWatchlist, { lotId });
      await subscribe(t, STRANGER);
      await setWatchAlertSetting(t, paused !== true);
      await t.run(async (ctx) => {
        await ctx.db.insert("userPreferences", {
          userId: STRANGER,
          notificationsWatchedLots: enabled,
          notificationsBidOutbid: legacyOff === true ? false : undefined,
          notificationsWatchlistEnding:
            legacyOff === true ? "disabled" : undefined,
          updatedAt: Date.now(),
        });
      });

      await closeAndSettle(t, world.auctionId);
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      expect(await rowsFor(t, STRANGER, "watchedLotNotSold")).toHaveLength(1);
      const queued = await queuedPushes(t);
      expect(queued).toHaveLength(pushes);
      if (pushes > 0)
        expect(queued[0].body).toBe("John Deere 8R did not sell.");
    }
  );
});

async function setWatchAlertSetting(t: Ctx, enabled: boolean): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("settings", {
      key: "watch_alerts_enabled",
      value: enabled,
      updatedAt: Date.now(),
    });
  });
}

// A push subscription for a user, so a push is queued for them.
async function subscribe(t: Ctx, userId: string): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("pushSubscriptions", {
      userId,
      endpoint: `https://push.example/${userId}`,
      p256dh: "p256dh-key",
      auth: "auth-key",
      createdAt: Date.now(),
    });
  });
}

interface QueuedPush {
  title: string;
  body: string;
  url: string;
  tag: string;
}

// Every push queued for sending, decoded from the pending sendPushBatch calls.
async function queuedPushes(t: Ctx): Promise<QueuedPush[]> {
  const jobs = await t.run(async (ctx) =>
    ctx.db.system.query("_scheduled_functions").collect()
  );
  const pushes: QueuedPush[] = [];
  for (const job of jobs) {
    if (!job.name.includes("sendPushBatch")) continue;
    const [args] = job.args as unknown as [{ messages: { payload: string }[] }];
    for (const message of args.messages) {
      pushes.push(JSON.parse(message.payload) as QueuedPush);
    }
  }
  return pushes;
}

// 10:00 SAST on 9 December 2026, outside quiet hours.
const DAY_TIME = Date.UTC(2026, 11, 9, 8, 0);

// The next 10:00 SAST on or before a moment's SAST day (outside quiet hours).
function todayTenAm(now: number): number {
  const sastOffset = 2 * 60 * 60 * 1000;
  const dayMs = 24 * 60 * 60 * 1000;
  const sastDayStart = Math.floor((now + sastOffset) / dayMs) * dayMs;
  return sastDayStart + 10 * 60 * 60 * 1000 - sastOffset;
}
// 22:00 SAST on 8 December 2026, inside quiet hours.
const NIGHT_TIME = Date.UTC(2026, 11, 8, 20, 0);

describe("push tags, limits and payment rows (fix round)", () => {
  it("tags an outbid push with its lot so the newest replaces the last", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await subscribe(t, BIDDER_A);
    await t.run(async (ctx) => {
      await ctx.db.insert("watchlist", { userId: BIDDER_A, lotId });
    });
    // Watched-lot pushes wait for daytime, so pin the clock to 10:00 SAST and
    // move the sale window round it.
    vi.useFakeTimers();
    try {
      const tenAm = todayTenAm(Date.now());
      vi.setSystemTime(tenAm);
      await t.run(async (ctx) => {
        await ctx.db.patch("auctions", world.auctionId, {
          startTime: tenAm - 10 * MINUTE,
          endTime: tenAm + 10 * MINUTE,
        });
        await ctx.db.insert("settings", {
          key: "watch_alerts_enabled",
          value: true,
          updatedAt: tenAm,
        });
      });
      await placeBid(t, BIDDER_A, lotId, START_PRICE);
      await placeBid(t, BIDDER_B, lotId, START_PRICE + MIN_INCREMENT);
      expect((await queuedPushes(t)).map((push) => push.tag)).toContain(
        `outbid-${String(lotId)}`
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds a second push for the same lot inside 30 minutes and sends the latest state later", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await subscribe(t, BIDDER_A);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(DAY_TIME);
      // The sale must still be open when the held push is flushed.
      await t.run(async (ctx) => {
        await ctx.db.patch("auctions", world.auctionId, {
          startTime: DAY_TIME - 10 * MINUTE,
          endTime: DAY_TIME + 2 * 60 * MINUTE,
        });
      });
      await t.run(async (ctx: MutationCtx) => {
        await notify(ctx, {
          recipientId: BIDDER_A,
          kind: "outbid",
          target: { type: "lot", lotId },
          snapshot: { lotTitle: "John Deere 8R", amount: 100_000 },
          eventKey: "limit-1",
          pushTag: `outbid-${String(lotId)}`,
        });
      });
      vi.setSystemTime(DAY_TIME + 5 * MINUTE);
      await t.run(async (ctx: MutationCtx) => {
        await notify(ctx, {
          recipientId: BIDDER_A,
          kind: "outbid",
          target: { type: "lot", lotId },
          snapshot: { lotTitle: "John Deere 8R", amount: 110_000 },
          eventKey: "limit-2",
          pushTag: `outbid-${String(lotId)}`,
        });
      });
      expect(await queuedPushes(t)).toHaveLength(1);
      expect(await rowsFor(t, BIDDER_A, "outbid")).toHaveLength(2);

      vi.setSystemTime(DAY_TIME + 31 * MINUTE);
      await t.mutation(internal.push.flushThrottledPush, {
        userId: BIDDER_A,
        lotId,
      });
      const pushes = await queuedPushes(t);
      expect(pushes).toHaveLength(2);
      expect(pushes[1].body).toContain("110");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends no watched-lot push during quiet hours, but always writes the row", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await subscribe(t, BIDDER_A);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(NIGHT_TIME);
      await t.run(async (ctx: MutationCtx) => {
        await notify(ctx, {
          recipientId: BIDDER_A,
          kind: "watchedLotClosing",
          target: { type: "lot", lotId },
          snapshot: { lotTitle: "John Deere 8R", closesAt: NIGHT_TIME },
          eventKey: "night-1",
        });
      });
      expect(await queuedPushes(t)).toHaveLength(0);
      expect(await rowsFor(t, BIDDER_A, "watchedLotClosing")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("exempts payment pushes from the quiet hours and the per-lot limit", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await subscribe(t, BIDDER_A);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(NIGHT_TIME);
      await t.run(async (ctx: MutationCtx) => {
        await notify(ctx, {
          recipientId: BIDDER_A,
          kind: "lotWon",
          target: { type: "lot", lotId },
          snapshot: {
            lotTitle: "John Deere 8R",
            amount: 100_000,
            payBy: NIGHT_TIME,
          },
          eventKey: "won-night",
        });
        await notify(ctx, {
          recipientId: BIDDER_A,
          kind: "payByReminder",
          target: { type: "lot", lotId },
          snapshot: {
            lotTitle: "John Deere 8R",
            amount: 100_000,
            payBy: NIGHT_TIME,
          },
          eventKey: "payby-night",
        });
      });
      expect(await queuedPushes(t)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends the pay-by push text from pushBody, without the rand amount", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 0 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await closeAndSettle(t, world.auctionId);
    const paymentId = await paymentIdOf(t, lotId);
    await subscribe(t, BIDDER_A);
    await t.run(async (ctx: MutationCtx) => {
      await notify(ctx, {
        recipientId: BIDDER_A,
        kind: "payByReminder",
        target: { type: "payment", paymentId, lotId },
        snapshot: {
          lotTitle: "JCB 3CX 4x4 TLB",
          amount: 105_750,
          payBy: Date.UTC(2026, 11, 9, 15, 0),
          dueLabel: "today",
        },
        eventKey: "payby-body",
        pushBody: "Payment due today · JCB 3CX 4x4 TLB. Pay by 17:00.",
      });
    });
    const [push] = await queuedPushes(t);
    expect(push.body).toBe(
      "Payment due today · JCB 3CX 4x4 TLB. Pay by 17:00."
    );
    expect(push.body).not.toContain("R\u00a0");
    expect(push.url).toBe(`/dashboard/bids?tab=won&lot=${lotId}`);
    const [row] = await rowsFor(t, BIDDER_A, "payByReminder");
    expect(row.message).toContain("R\u00a0105\u00a0750");
  });

  it("keeps one payment row that moves from won to pay-by, bumping it only when the state changes", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 0 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(DAY_TIME);
      await closeAndSettle(t, world.auctionId);
      const paymentId = await paymentIdOf(t, lotId);
      const [won] = await rowsFor(t, BIDDER_A, "lotWon");
      expect(won.eventKey).toBe(`payment:${String(paymentId)}`);

      vi.setSystemTime(DAY_TIME + 10 * MINUTE);
      await t.run(async (ctx: MutationCtx) => {
        await notify(ctx, {
          recipientId: BIDDER_A,
          kind: "lotWon",
          target: { type: "payment", paymentId, lotId },
          snapshot: {
            lotTitle: "John Deere 8R",
            amount: 10_000,
            payBy: DAY_TIME,
          },
          eventKey: `payment:${String(paymentId)}`,
          onExisting: "refreshIfChanged",
        });
      });
      const [same] = await rowsFor(t, BIDDER_A, "lotWon");
      expect(same.createdAt).toBe(won.createdAt);

      vi.setSystemTime(DAY_TIME + 20 * MINUTE);
      await t.run(async (ctx: MutationCtx) => {
        await notify(ctx, {
          recipientId: BIDDER_A,
          kind: "payByReminder",
          target: { type: "payment", paymentId, lotId },
          snapshot: {
            lotTitle: "John Deere 8R",
            amount: 10_000,
            payBy: DAY_TIME,
            dueLabel: "today",
          },
          eventKey: `payment:${String(paymentId)}`,
          onExisting: "refreshIfChanged",
        });
      });
      expect(await rowsFor(t, BIDDER_A, "lotWon")).toHaveLength(0);
      const [due] = await rowsFor(t, BIDDER_A, "payByReminder");
      expect(due._id).toBe(won._id);
      expect(due.createdAt).toBe(DAY_TIME + 20 * MINUTE);
      expect(due.isRead).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves the buyer's payment row to claimed and to received, and pins it while unpaid and due within a day", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 0 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await closeAndSettle(t, world.auctionId);
    const paymentId = await paymentIdOf(t, lotId);
    await t.run(async (ctx) => {
      await ctx.db.patch("lotPayments", paymentId, {
        payBy: Date.now() + 2 * 60 * MINUTE,
      });
    });

    await t
      .withIdentity({ subject: BIDDER_A })
      .mutation(api.lotPayments.claimLotPaid, { lotId });
    const claimed = await listAs(t, BIDDER_A);
    expect(
      claimed.filter((row) => row.target?.type === "payment")
    ).toHaveLength(1);
    expect(rowOf(claimed, "paymentClaimed").pinnedUntilPaid).toBe(true);

    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.lotPayments.confirmLotPayment, { paymentId });
    const received = rowOf(await listAs(t, BIDDER_A), "lotPaymentConfirmed");
    expect(received.pinnedUntilPaid).toBe(false);
  });

  it("keeps a watcher's row readable when the lot is public, even if they never bid", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await t.run(async (ctx: MutationCtx) => {
      await notify(ctx, {
        recipientId: STRANGER,
        kind: "watchedLotClosing",
        target: { type: "lot", lotId },
        snapshot: { lotTitle: "John Deere 8R", closesAt: Date.now() },
        eventKey: "watch-closing",
        push: false,
      });
    });
    const row = rowOf(await listAs(t, STRANGER), "watchedLotClosing");
    expect(row.resolution).toBe("current");
    expect(row.card?.title).toBe("John Deere 8R");
  });

  it("shows the seller a payment row as their sale, not as a buyer action", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 0 });
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await closeAndSettle(t, world.auctionId);
    const paymentId = await paymentIdOf(t, lotId);
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.lotPayments.confirmLotPayment, { paymentId });
    const sold = rowOf(await listAs(t, SELLER), "buyerPaid");
    expect(sold.action).toEqual({
      label: "View sale",
      href: `/dashboard/listings/${String(lotId)}/sale`,
    });
  });
});

describe("sale-opening pushes and quiet hours (fix round)", () => {
  it("uses the showroom auction title in new pushes and in the old inbox notice", async () => {
    const t = makeContext();
    vi.useFakeTimers();
    try {
      const now = todayTenAm(Date.now());
      vi.setSystemTime(now);
      const { auctionId } = await seedMarket(t);
      await subscribe(t, BIDDER_A);
      const legacy = "Showroom stock: fixed-price tractors and implements";
      const oldId = await t.run(async (ctx) => {
        await ctx.db.patch("auctions", auctionId, {
          title: legacy,
          seedId: "wbt:auction:listings",
          startTime: now,
        });
        await ctx.db.insert("settings", {
          key: "push_reminders_enabled",
          value: true,
          updatedAt: now,
        });
        await ctx.db.insert("saleReminders", {
          userId: BIDDER_A,
          auctionId,
          status: "pending",
          startTime: now,
          createdAt: now,
        });
        return await ctx.db.insert("notifications", {
          recipientId: BIDDER_A,
          type: "info",
          title: `${legacy} is open`,
          message: "Bidding has started.",
          isRead: false,
          createdAt: now - MINUTE,
          kind: "saleOpening",
          category: "bids",
          target: { type: "sale", auctionId },
          snapshot: { saleName: legacy },
        });
      });
      const sent = await t.run((ctx) => sendDueSaleRemindersHandler(ctx, now));
      expect(sent).toMatchObject({ sent: 1 });
      expect(await queuedPushes(t)).toMatchObject([
        { title: "Showroom stock auction is open" },
      ]);
      const rows = await rowsFor(t, BIDDER_A, "saleOpening");
      expect(rows.find((row) => row._id !== oldId)?.title).toBe(
        "Showroom stock auction is open"
      );
      const { page } = await t
        .withIdentity({ subject: BIDDER_A })
        .query(api.notifications.listInbox, {
          filter: "all",
          paginationOpts: { numItems: 10, cursor: null },
        });
      expect(page.find((row) => row._id === oldId)).toMatchObject({
        title: "Showroom stock auction is open",
        card: { title: "Showroom stock auction" },
      });
      expect(
        await t.run((ctx) => ctx.db.get("notifications", oldId))
      ).toMatchObject({ title: `${legacy} is open` });
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes the sale-open notice but sends no push between 21:00 and 06:00 SAST", async () => {
    const t = makeContext();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(NIGHT_TIME);
      const world = await seedMarket(t);
      await subscribe(t, BIDDER_A);
      await t.run(async (ctx) => {
        await ctx.db.insert("settings", {
          key: "push_reminders_enabled",
          value: true,
          updatedAt: NIGHT_TIME,
        });
        await ctx.db.insert("saleReminders", {
          userId: BIDDER_A,
          auctionId: world.auctionId,
          status: "pending",
          startTime: NIGHT_TIME - 10 * MINUTE,
          createdAt: NIGHT_TIME,
        });
      });

      const night = await t.run((ctx) =>
        sendDueSaleRemindersHandler(ctx, NIGHT_TIME)
      );
      expect(night).toEqual({ sent: 1, hasMore: false });
      expect(await rowsFor(t, BIDDER_A, "saleOpening")).toHaveLength(1);
      expect(await queuedPushes(t)).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("admin announcement list (review round 2)", () => {
  it("lists a new announcement through api.admin.queries.listAnnouncements", async () => {
    const t = makeContext();
    await seedMarket(t);
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.mutations.createAnnouncement, {
        title: "Maintenance",
        message: "The site is down on Sunday night.",
      });
    const result = await t
      .withIdentity({ subject: ADMIN })
      .query(api.admin.queries.listAnnouncements, {
        paginationOpts: { numItems: 10, cursor: null },
      });
    expect(result.page).toHaveLength(1);
    expect(result.page[0].title).toBe("Maintenance");
    expect(result.page[0].readCount).toBe(0);
    expect(result.page[0]).not.toHaveProperty("kind");
    expect(result.page[0]).not.toHaveProperty("eventKey");
  });
});

describe("sale-scoped outbid and voided-bid keys (review round 2)", () => {
  it("keys an outbid notice by sale as well as lot, amount and leader", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await t.run(async (ctx) => {
      await ctx.db.insert("watchlist", { userId: BIDDER_A, lotId });
    });
    vi.useFakeTimers();
    try {
      const tenAm = todayTenAm(Date.now());
      vi.setSystemTime(tenAm);
      await t.run(async (ctx) => {
        await ctx.db.patch("auctions", world.auctionId, {
          startTime: tenAm - 10 * MINUTE,
          endTime: tenAm + 10 * MINUTE,
        });
        await ctx.db.insert("settings", {
          key: "watch_alerts_enabled",
          value: true,
          updatedAt: tenAm,
        });
      });
      await placeBid(t, BIDDER_A, lotId, START_PRICE);
      await placeBid(t, BIDDER_B, lotId, START_PRICE + MIN_INCREMENT);
    } finally {
      vi.useRealTimers();
    }
    const [row] = await rowsFor(t, BIDDER_A, "outbid");
    expect(row.eventKey).toBe(
      `outbid:${String(lotId)}:${String(world.auctionId)}:${String(START_PRICE + MIN_INCREMENT)}:${BIDDER_A}`
    );
  });

  it("keys the new top bidder's seller notice by sale when the top bid is voided", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { reservePrice: 50_000 });
    await placeBid(t, BIDDER_B, lotId, START_PRICE);
    await placeBid(t, BIDDER_A, lotId, START_PRICE + MIN_INCREMENT);
    await closeAndSettle(t, world.auctionId);
    const topBid = await t.run(async (ctx) =>
      ctx.db
        .query("bids")
        .withIndex("by_bidder_lot", (q) =>
          q.eq("bidderId", BIDDER_A).eq("lotId", lotId)
        )
        .first()
    );
    if (!topBid) throw new Error("No top bid to void.");
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.mutations.voidBid, {
        bidId: topBid._id,
        reason: "Test void",
      });
    const [row] = await rowsFor(t, BIDDER_B, "bidWithSeller");
    expect(row.eventKey).toBe(
      `bid-with-seller:${String(lotId)}:${String(world.auctionId)}`
    );
  });
});

describe("held watched-lot pushes are rechecked and cleaned up (review round 2)", () => {
  // Watch alerts on, BIDDER_A watching a fresh lot with a push subscription,
  // and the clock at 10:00 SAST so no push is held for quiet hours.
  async function watchedLotAtDaytime(t: Ctx) {
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await subscribe(t, BIDDER_A);
    const tenAm = todayTenAm(Date.now());
    vi.setSystemTime(tenAm);
    await t.run(async (ctx) => {
      await ctx.db.insert("watchlist", { userId: BIDDER_A, lotId });
      await ctx.db.insert("settings", {
        key: "watch_alerts_enabled",
        value: true,
        updatedAt: tenAm,
      });
      await ctx.db.patch("auctions", world.auctionId, {
        startTime: tenAm - 10 * MINUTE,
        endTime: tenAm + 10 * MINUTE,
      });
    });
    return { world, lotId, tenAm };
  }

  // Outbids BIDDER_A once (sent), then outbids them again inside the window (held).
  async function heldOutbid(t: Ctx, lotId: Id<"lots">) {
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await placeBid(t, BIDDER_B, lotId, START_PRICE + MIN_INCREMENT);
    await placeBid(t, BIDDER_A, lotId, START_PRICE + 2 * MIN_INCREMENT);
    await placeBid(t, STRANGER, lotId, START_PRICE + 3 * MIN_INCREMENT);
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("drops a held outbid when the user leads again before the window ends", async () => {
    const t = makeContext();
    const { lotId, tenAm } = await watchedLotAtDaytime(t);
    await heldOutbid(t, lotId);
    expect(await queuedPushes(t)).toHaveLength(1);

    await placeBid(t, BIDDER_A, lotId, START_PRICE + 4 * MIN_INCREMENT);
    vi.setSystemTime(tenAm + 31 * MINUTE);
    await t.mutation(internal.push.flushThrottledPush, {
      userId: BIDDER_A,
      lotId,
    });
    expect(await queuedPushes(t)).toHaveLength(1);
  });

  it("drops a held push when the lot closes before the flush", async () => {
    const t = makeContext();
    const { world, lotId, tenAm } = await watchedLotAtDaytime(t);
    await heldOutbid(t, lotId);
    expect(await queuedPushes(t)).toHaveLength(1);

    await closeAndSettle(t, world.auctionId);
    vi.setSystemTime(tenAm + 31 * MINUTE);
    await t.mutation(internal.push.flushThrottledPush, {
      userId: BIDDER_A,
      lotId,
    });
    expect(await queuedPushes(t)).toHaveLength(1);
  });

  it("drops a held push when the user has switched watched-lot alerts off", async () => {
    const t = makeContext();
    const { lotId, tenAm } = await watchedLotAtDaytime(t);
    await heldOutbid(t, lotId);
    expect(await queuedPushes(t)).toHaveLength(1);

    await t.run(async (ctx) => {
      await ctx.db.insert("userPreferences", {
        userId: BIDDER_A,
        notificationsWatchedLots: false,
        updatedAt: Date.now(),
      });
    });
    vi.setSystemTime(tenAm + 31 * MINUTE);
    await t.mutation(internal.push.flushThrottledPush, {
      userId: BIDDER_A,
      lotId,
    });
    expect(await queuedPushes(t)).toHaveLength(1);
  });

  it("drops a held push that comes due in quiet hours", async () => {
    const t = makeContext();
    const { lotId, tenAm } = await watchedLotAtDaytime(t);
    await heldOutbid(t, lotId);
    expect(await queuedPushes(t)).toHaveLength(1);

    // 23:00 SAST: the held push is stale for the night and is dropped.
    vi.setSystemTime(tenAm + 13 * 60 * MINUTE);
    await t.mutation(internal.push.flushThrottledPush, {
      userId: BIDDER_A,
      lotId,
    });
    expect(await queuedPushes(t)).toHaveLength(1);
  });

  it("keeps a held push when the flush arrives before the window ends", async () => {
    const t = makeContext();
    const { world, lotId, tenAm } = await watchedLotAtDaytime(t);
    // The sale runs past the second flush.
    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", world.auctionId, {
        endTime: tenAm + 2 * 60 * MINUTE,
      });
    });
    await heldOutbid(t, lotId);

    vi.setSystemTime(tenAm + 5 * MINUTE);
    await t.mutation(internal.push.flushThrottledPush, {
      userId: BIDDER_A,
      lotId,
    });
    expect(await queuedPushes(t)).toHaveLength(1);

    vi.setSystemTime(tenAm + 31 * MINUTE);
    await t.mutation(internal.push.flushThrottledPush, {
      userId: BIDDER_A,
      lotId,
    });
    expect(await queuedPushes(t)).toHaveLength(2);
  });

  it("removes the throttle row once its window has passed and nothing is held", async () => {
    const t = makeContext();
    const { lotId, tenAm } = await watchedLotAtDaytime(t);
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await placeBid(t, BIDDER_B, lotId, START_PRICE + MIN_INCREMENT);
    const rowsBefore = await t.run(async (ctx) =>
      ctx.db.query("pushThrottle").collect()
    );
    expect(rowsBefore).toHaveLength(1);

    vi.setSystemTime(tenAm + 31 * MINUTE);
    await t.mutation(internal.push.flushThrottledPush, {
      userId: BIDDER_A,
      lotId,
    });
    const rowsAfter = await t.run(async (ctx) =>
      ctx.db.query("pushThrottle").collect()
    );
    expect(rowsAfter).toHaveLength(0);
  });

  it("keeps one pending flush per row when a new window starts before the old flush runs", async () => {
    const t = makeContext();
    const { world, lotId, tenAm } = await watchedLotAtDaytime(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("auctions", world.auctionId, {
        endTime: tenAm + 2 * 60 * MINUTE,
      });
    });
    const pendingFlushes = async () =>
      (
        await t.run(async (ctx) =>
          ctx.db.system.query("_scheduled_functions").collect()
        )
      ).filter(
        (job) =>
          job.name.includes("flushThrottledPush") &&
          job.state.kind === "pending" &&
          (job.args[0] as { userId?: string } | undefined)?.userId === BIDDER_A
      ).length;

    // First outbid opens a window and schedules its flush.
    await placeBid(t, BIDDER_A, lotId, START_PRICE);
    await placeBid(t, BIDDER_B, lotId, START_PRICE + MIN_INCREMENT);
    expect(await pendingFlushes()).toBe(1);

    // The window has passed but its flush is late; a new outbid starts a
    // new window on the same row. The pending flush reschedules itself,
    // so no second chain may start.
    vi.setSystemTime(tenAm + 31 * MINUTE);
    await placeBid(t, BIDDER_A, lotId, START_PRICE + 2 * MIN_INCREMENT);
    await placeBid(t, BIDDER_B, lotId, START_PRICE + 3 * MIN_INCREMENT);
    expect(await pendingFlushes()).toBe(1);
  });
});

/**
 * Inserts one notice straight into the table, with the category its kind has
 * (or none, for a legacy row).
 *
 * @param t - The test context
 * @param recipientId - Who the row is for ("all" for a broadcast)
 * @param kind - The kind, or undefined for a legacy row
 * @param isRead - Whether the row is already read
 */
async function insertCountRow(
  t: Ctx,
  recipientId: string,
  kind: NotificationKind | undefined,
  isRead = false
): Promise<void> {
  await t.run(async (ctx: MutationCtx) => {
    await ctx.db.insert("notifications", {
      recipientId,
      type: "info",
      title: "t",
      message: "m",
      link: "/x",
      isRead,
      createdAt: Date.now(),
      ...(kind === undefined ? {} : { kind, category: categoryOf(kind) }),
    });
  });
}

describe("unread counts by category (N2b)", () => {
  it("reads zero for every chip when signed out", async () => {
    const t = makeContext();
    await seedMarket(t);
    const counts = await t.query(
      api.notifications.getUnreadCountsByCategory,
      {}
    );
    const empty = { count: 0, capped: false };
    expect(counts).toEqual({
      all: empty,
      bids: empty,
      selling: empty,
      account: empty,
      admin: empty,
    });
  });

  it("counts each chip from the rows its filter lists, broadcasts under All and Account", async () => {
    const t = makeContext();
    await seedMarket(t);
    await insertCountRow(t, BIDDER_A, "outbid");
    await insertCountRow(t, BIDDER_A, "outbid", true);
    await insertCountRow(t, BIDDER_A, "watchedLotClosing");
    await insertCountRow(t, BIDDER_A, "depositRefunded");
    await insertCountRow(t, BIDDER_A, "reserveDecisionNeeded");
    await insertCountRow(t, BIDDER_A, undefined);
    await insertCountRow(t, "all", "announcement");
    const counts = await t
      .withIdentity({ subject: BIDDER_A })
      .query(api.notifications.getUnreadCountsByCategory, {});
    expect(counts.all).toEqual({ count: 6, capped: false });
    expect(counts.bids).toEqual({ count: 2, capped: false });
    expect(counts.selling).toEqual({ count: 1, capped: false });
    expect(counts.account).toEqual({ count: 2, capped: false });
    expect(counts.admin).toEqual({ count: 0, capped: false });
  });

  it("agrees with the unread total the bell shows", async () => {
    const t = makeContext();
    await seedMarket(t);
    await insertCountRow(t, BIDDER_A, "outbid");
    await insertCountRow(t, BIDDER_A, "depositRefunded");
    await insertCountRow(t, "all", "announcement");
    const viewer = t.withIdentity({ subject: BIDDER_A });
    const counts = await viewer.query(
      api.notifications.getUnreadCountsByCategory,
      {}
    );
    const total = await viewer.query(api.notifications.getUnreadCount, {});
    expect(counts.all.count).toBe(total.count);
  });

  it("counts the admin feed for admins only", async () => {
    const t = makeContext();
    await seedMarket(t);
    await insertCountRow(t, ADMIN, "depositRefundRequested");
    await insertCountRow(t, BIDDER_A, "depositRefundRequested");
    const admin = await t
      .withIdentity({ subject: ADMIN })
      .query(api.notifications.getUnreadCountsByCategory, {});
    const buyer = await t
      .withIdentity({ subject: BIDDER_A })
      .query(api.notifications.getUnreadCountsByCategory, {});
    expect(admin.admin).toEqual({ count: 1, capped: false });
    expect(buyer.admin).toEqual({ count: 0, capped: false });
  });

  it("caps each chip at 100 and reports it, reading a bounded window", async () => {
    const t = makeContext();
    await seedMarket(t);
    for (let i = 0; i < 101; i++) {
      await insertCountRow(t, STRANGER, "outbid");
    }
    const counts = await t
      .withIdentity({ subject: STRANGER })
      .query(api.notifications.getUnreadCountsByCategory, {});
    expect(counts.bids).toEqual({ count: 100, capped: true });
    expect(counts.all).toEqual({ count: 100, capped: true });
    expect(counts.account).toEqual({ count: 0, capped: false });
  });

  it("counts a category from its own rows, even when older rows fill the cap", async () => {
    const t = makeContext();
    await seedMarket(t);
    for (let i = 0; i < 101; i++) {
      await insertCountRow(t, STRANGER, "outbid");
    }
    await insertCountRow(t, STRANGER, "reserveDecisionNeeded");
    const counts = await t
      .withIdentity({ subject: STRANGER })
      .query(api.notifications.getUnreadCountsByCategory, {});
    expect(counts.selling).toEqual({ count: 1, capped: false });
    expect(counts.bids).toEqual({ count: 100, capped: true });
    expect(counts.all).toEqual({ count: 100, capped: true });
  });
});

describe("inbox page size (N2b)", () => {
  it("returns up to 200 rows in one page, and says when more follow", async () => {
    const t = makeContext();
    await seedMarket(t);
    const base = Date.now();
    await t.run(async (ctx: MutationCtx) => {
      for (let i = 0; i < 205; i++) {
        await ctx.db.insert("notifications", {
          recipientId: STRANGER,
          type: "info",
          title: `Row ${String(i)}`,
          message: "m",
          isRead: false,
          createdAt: base - i,
        });
      }
    });
    const page = await t
      .withIdentity({ subject: STRANGER })
      .query(api.notifications.listInbox, {
        filter: "all",
        paginationOpts: { numItems: 500, cursor: null },
      });
    expect(page.page).toHaveLength(200);
    expect(page.isDone).toBe(false);
    expect(page.page[0].title).toBe("Row 0");
  });
});

describe("unread inbox list (N2b review)", () => {
  /** Newest-first unread titles for `Unread 0` … `Unread 4`. */
  const UNREAD_TITLES = Array.from(
    { length: 5 },
    (_, i) => `Unread ${String(i)}`
  );

  /**
   * Walks the new-only view page by page and collects the titles in order.
   *
   * @param t - The test context
   * @param subject - The viewer
   * @param numItems - Rows per page
   * @returns Every title the pages hold, in order
   */
  async function unreadTitlesByPage(
    t: Ctx,
    subject: string,
    numItems: number
  ): Promise<string[]> {
    const viewer = t.withIdentity({ subject });
    const titles: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard++) {
      const page: {
        page: { title: string }[];
        isDone: boolean;
        continueCursor: string;
      } = await viewer.query(api.notifications.listInbox, {
        filter: "all",
        unreadOnly: true,
        paginationOpts: { numItems, cursor },
      });
      titles.push(...page.page.map((row) => row.title));
      if (page.isDone) return titles;
      cursor = page.continueCursor;
    }
    return titles;
  }

  it("lists every unread row for the new-only view, however far down the inbox", async () => {
    const t = makeContext();
    await seedMarket(t);
    const base = Date.now();
    await t.run(async (ctx: MutationCtx) => {
      for (let i = 0; i < 25; i++) {
        await ctx.db.insert("notifications", {
          recipientId: STRANGER,
          type: "info",
          title: `Read ${String(i)}`,
          message: "m",
          isRead: true,
          createdAt: base - i,
        });
      }
      for (let i = 0; i < 5; i++) {
        await ctx.db.insert("notifications", {
          recipientId: STRANGER,
          type: "info",
          title: `Unread ${String(i)}`,
          message: "m",
          isRead: false,
          createdAt: base - 1000 - i,
        });
      }
    });
    const page = await t
      .withIdentity({ subject: STRANGER })
      .query(api.notifications.listInbox, {
        filter: "all",
        unreadOnly: true,
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(page.page.map((row) => row.title)).toEqual(UNREAD_TITLES);
    expect(page.isDone).toBe(true);
  });

  it("lists a category's unread rows past its newer read ones", async () => {
    const t = makeContext();
    await seedMarket(t);
    const base = Date.now();
    await t.run(async (ctx: MutationCtx) => {
      for (let i = 0; i < 25; i++) {
        await ctx.db.insert("notifications", {
          recipientId: BIDDER_A,
          type: "info",
          title: `Read ${String(i)}`,
          message: "m",
          isRead: true,
          createdAt: base - i,
          kind: "outbid",
          category: "bids",
        });
      }
      for (let i = 0; i < 5; i++) {
        await ctx.db.insert("notifications", {
          recipientId: BIDDER_A,
          type: "info",
          title: `Unread ${String(i)}`,
          message: "m",
          isRead: false,
          createdAt: base - 1000 - i,
          kind: "outbid",
          category: "bids",
        });
      }
    });
    const page = await t
      .withIdentity({ subject: BIDDER_A })
      .query(api.notifications.listInbox, {
        filter: "bids",
        unreadOnly: true,
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(page.page.map((row) => row.title)).toEqual(UNREAD_TITLES);
  });

  it("pages the new view without repeating or dropping a row", async () => {
    const t = makeContext();
    await seedMarket(t);
    const base = Date.now();
    await t.run(async (ctx: MutationCtx) => {
      for (let i = 0; i < 5; i++) {
        await ctx.db.insert("notifications", {
          recipientId: STRANGER,
          type: "info",
          title: `Unread ${String(i)}`,
          message: "m",
          isRead: false,
          createdAt: base - 1000 - i,
        });
      }
    });
    expect(await unreadTitlesByPage(t, STRANGER, 2)).toEqual(UNREAD_TITLES);
  });

  it("lists unread broadcasts in the new view and drops the ones the viewer has read", async () => {
    const t = makeContext();
    await seedMarket(t);
    const readNotice = await t.run(async (ctx: MutationCtx) =>
      ctx.db.insert("notifications", {
        recipientId: "all",
        type: "info",
        title: "Read notice",
        message: "m",
        isRead: false,
        createdAt: Date.now() - 2000,
      })
    );
    await t.run(async (ctx: MutationCtx) => {
      await ctx.db.insert("notifications", {
        recipientId: "all",
        type: "info",
        title: "Unread notice",
        message: "m",
        isRead: false,
        createdAt: Date.now() - 1000,
      });
    });
    const viewer = t.withIdentity({ subject: BIDDER_A });
    await viewer.mutation(api.notifications.markAsRead, {
      notificationId: readNotice,
    });
    const page = await viewer.query(api.notifications.listInbox, {
      filter: "all",
      unreadOnly: true,
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(page.page.map((row) => row.title)).toEqual(["Unread notice"]);
  });
});

describe("outbid action follows the lot's state (N2b review)", () => {
  it("offers View lot, not Bid again, once the lot's sale has closed", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { title: "Ended tractor" });
    await t.run(async (ctx: MutationCtx) => {
      await ctx.db.patch("auctions", world.auctionId, {
        endTime: Date.now() - MINUTE,
      });
      await notify(ctx, {
        recipientId: BIDDER_A,
        kind: "outbid",
        target: { type: "lot", lotId },
        snapshot: { lotTitle: "Ended tractor", amount: 10100 },
        eventKey: "outbid:ended",
      });
    });
    const row = rowOf(await listAs(t, BIDDER_A), "outbid");
    expect(row.action).toEqual({
      label: "View lot",
      href: `/auction/${lotId}`,
    });
  });

  it("offers View lot once the lot has sold", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { title: "Sold tractor" });
    await t.run(async (ctx: MutationCtx) => {
      await ctx.db.patch("lots", lotId, { status: "sold" });
      await notify(ctx, {
        recipientId: BIDDER_A,
        kind: "outbid",
        target: { type: "lot", lotId },
        snapshot: { lotTitle: "Sold tractor", amount: 10100 },
        eventKey: "outbid:sold",
      });
    });
    const row = rowOf(await listAs(t, BIDDER_A), "outbid");
    expect(row.action).toEqual({
      label: "View lot",
      href: `/auction/${lotId}`,
    });
  });

  it("offers View lot while the lot's sale is not published, to someone the lot is shown to", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world, { title: "Draft-sale tractor" });
    await t.run(async (ctx: MutationCtx) => {
      await ctx.db.patch("auctions", world.auctionId, { status: "draft" });
      await notify(ctx, {
        recipientId: SELLER,
        kind: "outbid",
        target: { type: "lot", lotId },
        snapshot: { lotTitle: "Draft-sale tractor", amount: 10100 },
        eventKey: "outbid:draft-sale",
      });
    });
    const row = rowOf(await listAs(t, SELLER), "outbid");
    expect(row.resolution).toBe("current");
    expect(row.action).toEqual({
      label: "View lot",
      href: `/auction/${lotId}`,
    });
  });
});

describe("reserve and pay-by copy (N-9, N-10)", () => {
  it("says the reserve was not met, with the top bid and the decision deadline", () => {
    const text = defaultTextFor("reserveDecisionNeeded", {
      lotTitle: "JCB 3CX",
      amount: 138000,
      decideBy: Date.UTC(2026, 10, 28, 7, 0),
    });
    expect(text.message).toBe(
      "Reserve not met. Top bid R 138 000. Decide by Sat 28 Nov, 09:00."
    );
    expect(text.title).toBe("Decide on the top bid");
  });

  it("titles a pay-by reminder by its due day, including a weekday beyond tomorrow", () => {
    expect(defaultTextFor("payByReminder", { dueLabel: "Monday" }).title).toBe(
      "Payment due Monday"
    );
  });
});

describe("public lots in the inbox (review round 2)", () => {
  it("withholds an assigned lot in an unpublished sale from a stranger", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const draftSale = await t.run(async (ctx) =>
      ctx.db.insert("auctions", {
        title: "Draft sale",
        status: "draft",
        startTime: Date.now() + MINUTE,
        endTime: Date.now() + 10 * MINUTE,
        createdBy: SELLER,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
    );
    const lotId = await createLot(t, world);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { auctionId: draftSale });
    });
    await t.run(async (ctx: MutationCtx) => {
      await notify(ctx, {
        recipientId: STRANGER,
        kind: "watchedLotClosing",
        target: { type: "lot", lotId },
        snapshot: { lotTitle: "John Deere 8R", closesAt: Date.now() },
        eventKey: "draft-sale-watch",
        push: false,
      });
    });
    const [row] = await listAs(t, STRANGER);
    expect(row.resolution).toBe("withdrawn");
  });

  it("withholds a lot hidden by reports, even when its status is public", async () => {
    const t = makeContext();
    const world = await seedMarket(t);
    const lotId = await createLot(t, world);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", lotId, { hiddenByFlags: true });
    });
    await t.run(async (ctx: MutationCtx) => {
      await notify(ctx, {
        recipientId: STRANGER,
        kind: "watchedLotClosing",
        target: { type: "lot", lotId },
        snapshot: { lotTitle: "John Deere 8R", closesAt: Date.now() },
        eventKey: "hidden-watch",
        push: false,
      });
    });
    const [row] = await listAs(t, STRANGER);
    expect(row.resolution).toBe("withdrawn");
  });
});
