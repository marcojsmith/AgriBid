/// <reference types="vite/client" />

/**
 * Notifications backend (ADR 0024) against an in-memory Convex backend:
 * `notify` (kinds, targets, snapshots, dedupe, in-place refresh and the push
 * policy), every emitter's real flow, the inbox and unread count and
 * `markAllRead`, with their authorisation, pagination and bounds.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { encryptPII } from "./lib/encryption";
import { formatRandToCent } from "./lib/money";
import { notify } from "./lib/notify";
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
  amount: number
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
    .mutation(api.auctions.mutations.bidding.placeBid, { lotId, amount });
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
    expect(row.link).toBe("/dashboard/bids");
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
      const auction = await ctx.db.get("auctions", world.auctionId);
      if (!auction) throw new Error("The sale is missing.");
      await notifyLotApprovedInSale(ctx, lot, auction);
      await notifyLotApprovedInSale(ctx, lot, auction);
    });
    const rows = await rowsFor(t, SELLER, "lotApprovedInSale");
    expect(rows).toHaveLength(1);
    expect(rows[0].message).toBe("John Deere 8R is in Year End Sale.");
  });
});

describe("inbox authorisation and ordering", () => {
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
      label: "Browse auctions",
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
      href: `/auction/${lotId}`,
    });
    const stranger = await t
      .withIdentity({ subject: STRANGER })
      .query(api.notifications.listInbox, {
        filter: "bids",
        paginationOpts: { numItems: 20, cursor: null },
      });
    expect(stranger.page[0].resolution).toBe("withdrawn");
    expect(stranger.page[0].card?.title).toBeUndefined();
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
    expect(defaultLinkFor("payByReminder", undefined)).toBe("/dashboard/bids");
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
    expect(defaultTextFor("lotLost", {}).message).toBe(
      "This lot sold for R\u00a00."
    );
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
    expect((await buyerRow()).action).toEqual({
      label: "Pay now",
      href: "/dashboard/bids",
    });
    expect((await buyerRow()).card?.title).toBe("John Deere 8R");
    expect(await listAs(t, STRANGER)).toHaveLength(0);

    await t
      .withIdentity({ subject: BIDDER_A })
      .mutation(api.lotPayments.claimLotPaid, { lotId });
    expect((await buyerRow()).action?.label).toBe("Payment status");

    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.lotPayments.confirmLotPayment, { paymentId });
    expect((await buyerRow()).action?.label).toBe("Collection details");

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
    expect(
      rowOf(await listAs(t, BIDDER_B), "depositRefundRequested").resolution
    ).toBe("withdrawn");

    const sellerRows = await listAs(t, SELLER);
    expect(rowOf(sellerRows, "payoutPaid").action?.label).toBe("View payout");
    expect(rowOf(sellerRows, "sellerBioRejected").action).toBeUndefined();
    expect(rowOf(sellerRows, "saleOpening").action).toEqual({
      label: "View sale",
      href: `/auctions/${String(world.auctionId)}`,
    });
    expect(rowOf(sellerRows, "registrationUpdate").resolution).toBe("current");
    expect(rowOf(sellerRows, "lotReviewRequested").resolution).toBe(
      "withdrawn"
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
