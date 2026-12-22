/// <reference types="vite/client" />

/**
 * Account suspension: an admin suspends and restores with a reason; a
 * suspended account cannot bid, arm a proxy or send a lot for approval, and
 * its standing proxies place no further bids. Everything already recorded
 * stays as it was.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { encryptPII } from "./lib/encryption";
import { REQUIRED_PHOTO_ANGLES } from "./lib/lotSpecs";
import schema from "./schema";
import { markUploadsChecked } from "./testUploads.helpers";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const ADMIN_2 = "user_admin_2";
const SELLER = "user_seller";
const ALICE = "user_alice";
const BOB = "user_bob";
const CAROL = "user_carol";
const NOW = Date.UTC(2026, 11, 22, 8, 0);
const REASON = "Bids not honoured";

const BID_REFUSED = "Your account is suspended. You can't bid.";
const SEND_REFUSED =
  "Your account is suspended. You can't send lots for approval.";

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;

const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

const tick = (ms = 10_000): void => {
  vi.setSystemTime(Date.now() + ms);
};

/**
 * Seeds two admins, a ready seller, three verified buyers and one open lot.
 *
 * @param t - Test context
 * @returns The open lot and a category
 */
async function seed(
  t: Ctx
): Promise<{ lotId: Id<"lots">; categoryId: Id<"equipmentCategories"> }> {
  const address = await encryptPII("Plot 7, Bon Accord, Pretoria");
  return await t.run(async (ctx) => {
    const now = Date.now();
    const profiles = [
      [ADMIN, "admin"],
      [ADMIN_2, "admin"],
      [SELLER, "seller"],
      [ALICE, "buyer"],
      [BOB, "buyer"],
      [CAROL, "buyer"],
    ] as const;
    for (const [userId, role] of profiles) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: true,
        createdAt: now,
        updatedAt: now,
        ...(userId === SELLER && {
          companyName: "Naidoo Landbou",
          sellerType: "farming_business" as const,
          vatRegistered: true,
          collectionAddress: address,
        }),
      });
    }
    await ctx.db.insert("settings", {
      key: "deposit_enabled",
      value: false,
      updatedAt: now,
    });
    await ctx.db.insert("counters", {
      name: "lots",
      total: 0,
      active: 0,
      pending: 0,
      draft: 0,
      soldCount: 0,
      updatedAt: now,
    });
    const categoryId = await ctx.db.insert("equipmentCategories", {
      name: "Tractors",
      isActive: true,
    });
    const auctionId = await ctx.db.insert("auctions", {
      title: "Sale",
      status: "published",
      startTime: now - 60_000,
      endTime: now + 3_600_000,
      createdBy: ADMIN,
      createdAt: now,
      updatedAt: now,
    });
    const lotId = await ctx.db.insert("lots", {
      title: "Open lot",
      make: "John Deere",
      model: "8R",
      year: 2020,
      operatingHours: 100,
      location: "Malmesbury",
      reservePrice: 50,
      startingPrice: 100,
      currentPrice: 100,
      minIncrement: 10,
      sellerId: SELLER,
      status: "assigned",
      auctionId,
      images: [],
    });
    return { lotId, categoryId };
  });
}

const suspend = (t: Ctx, userId: string, reason = REASON, by = ADMIN) =>
  as(t, by).mutation(api.admin.suspension.suspendUser, { userId, reason });

const restore = (t: Ctx, userId: string, reason = "Resolved", by = ADMIN) =>
  as(t, by).mutation(api.admin.suspension.restoreUser, { userId, reason });

const bid = (
  t: Ctx,
  userId: string,
  lotId: Id<"lots">,
  amount: number,
  maxBid?: number
) => {
  tick();
  return as(t, userId).mutation(api.auctions.mutations.bidding.placeBid, {
    lotId,
    amount,
    maxBid,
  });
};

const snapshot = (t: Ctx, lotId: Id<"lots">) =>
  t.run(async (ctx) => ({
    lot: await ctx.db.get("lots", lotId),
    bids: await ctx.db
      .query("bids")
      .withIndex("by_lot", (q) => q.eq("lotId", lotId))
      .collect(),
    proxies: await ctx.db
      .query("proxy_bids")
      .withIndex("by_lot", (q) => q.eq("lotId", lotId))
      .collect(),
  }));

const profileOf = (t: Ctx, userId: string) =>
  t.run(async (ctx) =>
    ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .unique()
  );

const audit = (t: Ctx) =>
  t.run(async (ctx) => ctx.db.query("auditLogs").collect());

/**
 * Fields that pass every submit check, with freshly stored photos (a file
 * belongs to one lot).
 *
 * @param t - Test context
 * @param categoryId - Category
 * @returns The lot fields
 */
async function lotFields(t: Ctx, categoryId: Id<"equipmentCategories">) {
  const pairs = await t.run(async (ctx) => {
    const out: [Id<"_storage">, string][] = [];
    for (const angle of REQUIRED_PHOTO_ANGLES) {
      out.push([await ctx.storage.store(new Blob([`photo-${angle}`])), angle]);
    }
    await markUploadsChecked(
      ctx,
      SELLER,
      out.map(([id]) => id)
    );
    return out;
  });
  const [front, rear, left, right, cab, hours, engine, tyres] = pairs.map(
    ([id]) => id
  );
  return {
    categoryId,
    make: "New Holland",
    model: "T6070",
    year: 2016,
    operatingHours: 4850,
    startingPrice: 400_000,
    reservePrice: 450_000,
    images: {
      front,
      rear,
      cabin: cab,
      engine,
      additional: [left, right, hours, tyres],
    },
    imageAngles: Object.fromEntries(pairs) as Record<
      string,
      (typeof REQUIRED_PHOTO_ANGLES)[number]
    >,
    collectionAddress: {
      line: "14 Kerk Street",
      town: "Malmesbury",
      postalCode: "7300",
      province: "western_cape" as const,
    },
  };
}

/**
 * Saves a draft that passes every submit check.
 *
 * @param t - Test context
 * @param categoryId - Category
 * @returns The draft id
 */
async function completeDraft(
  t: Ctx,
  categoryId: Id<"equipmentCategories">
): Promise<Id<"lots">> {
  const fields = await lotFields(t, categoryId);
  tick();
  const lotId = await as(t, SELLER).mutation(
    api.auctions.mutations.create.saveDraft,
    fields
  );
  tick();
  return lotId;
}

describe("suspend and restore", () => {
  it("records who, when and why, with an audit entry", async () => {
    const t = makeContext();
    await seed(t);

    await suspend(t, ALICE, `  ${REASON}  `);

    expect(await profileOf(t, ALICE)).toMatchObject({
      suspendedAt: NOW,
      suspendedBy: ADMIN,
      suspensionReason: REASON,
    });
    expect(await audit(t)).toMatchObject([
      {
        adminId: ADMIN,
        action: "SUSPEND_USER",
        targetId: ALICE,
        targetType: "user",
        details: REASON,
      },
    ]);
  });

  it("restores the account and audits the reason", async () => {
    const t = makeContext();
    await seed(t);
    await suspend(t, ALICE);

    await restore(t, ALICE, "Paid up");

    const profile = await profileOf(t, ALICE);
    expect(profile?.suspendedAt).toBeUndefined();
    expect(profile?.suspendedBy).toBeUndefined();
    expect(profile?.suspensionReason).toBeUndefined();
    expect((await audit(t))[1]).toMatchObject({
      action: "RESTORE_USER",
      targetId: ALICE,
      details: "Paid up",
    });
  });

  it("refuses anyone who is not an admin", async () => {
    const t = makeContext();
    await seed(t);

    await expect(suspend(t, ALICE, REASON, BOB)).rejects.toThrow(
      "Admin privileges required"
    );
    await expect(restore(t, ALICE, "x", BOB)).rejects.toThrow(
      "Admin privileges required"
    );
    await expect(
      t.mutation(api.admin.suspension.suspendUser, {
        userId: ALICE,
        reason: REASON,
      })
    ).rejects.toThrow("Not authenticated");
    expect(await audit(t)).toHaveLength(0);
  });

  it("refuses to suspend yourself or any admin", async () => {
    const t = makeContext();
    await seed(t);

    await expect(suspend(t, ADMIN)).rejects.toThrow(
      "You can't suspend your own account"
    );
    await expect(suspend(t, ADMIN_2)).rejects.toThrow(
      "Admin accounts can't be suspended"
    );
    expect((await profileOf(t, ADMIN_2))?.suspendedAt).toBeUndefined();
    expect(await audit(t)).toHaveLength(0);
  });

  it("needs a reason of a sensible length, a real user and a change of state", async () => {
    const t = makeContext();
    await seed(t);

    await expect(suspend(t, ALICE, "   ")).rejects.toThrow("Give a reason");
    await expect(suspend(t, ALICE, "x".repeat(501))).rejects.toThrow(
      "500 characters"
    );
    await expect(suspend(t, "user_nobody")).rejects.toThrow("User not found");
    await expect(restore(t, "user_nobody")).rejects.toThrow("User not found");
    await expect(restore(t, ALICE)).rejects.toThrow("is not suspended");
    await suspend(t, ALICE);
    await expect(suspend(t, ALICE)).rejects.toThrow("already suspended");
    await expect(restore(t, ALICE, " ")).rejects.toThrow("Give a reason");
  });

  it("refuses to promote a suspended account to admin", async () => {
    const t = makeContext();
    await seed(t);
    await suspend(t, ALICE);

    await expect(
      as(t, ADMIN).mutation(api.users.promoteToAdmin, { userId: ALICE })
    ).rejects.toThrow("Restore this account before");
    expect((await profileOf(t, ALICE))?.role).toBe("buyer");
  });
});

describe("bidding while suspended", () => {
  it("refuses a bid and a proxy, and writes nothing", async () => {
    const t = makeContext();
    const { lotId } = await seed(t);
    await suspend(t, ALICE);

    await expect(bid(t, ALICE, lotId, 100)).rejects.toThrow(BID_REFUSED);
    await expect(bid(t, ALICE, lotId, 100, 900)).rejects.toThrow(BID_REFUSED);

    const after = await snapshot(t, lotId);
    expect(after.bids).toHaveLength(0);
    expect(after.proxies).toHaveLength(0);
    expect(after.lot?.currentPrice).toBe(100);
  });

  it("lets a restored account bid again", async () => {
    const t = makeContext();
    const { lotId } = await seed(t);
    await suspend(t, ALICE);
    await restore(t, ALICE);

    await expect(bid(t, ALICE, lotId, 100)).resolves.toMatchObject({
      success: true,
    });
  });

  it("stops a standing proxy from counter-bidding", async () => {
    const t = makeContext();
    const { lotId } = await seed(t);
    await bid(t, BOB, lotId, 100, 1000);
    await suspend(t, BOB);

    await bid(t, ALICE, lotId, 110);

    const after = await snapshot(t, lotId);
    expect(after.lot?.winnerId).toBe(ALICE);
    expect(after.lot?.currentPrice).toBe(110);
    expect(after.bids.map((b) => [b.bidderId, b.amount, b.status])).toEqual([
      [BOB, 100, "valid"],
      [ALICE, 110, "valid"],
    ]);
    expect(after.proxies).toHaveLength(0);
  });

  it("does not let a suspended second proxy push up another bidder's price", async () => {
    const t = makeContext();
    const { lotId } = await seed(t);
    await bid(t, BOB, lotId, 100, 500);
    await suspend(t, BOB);

    await bid(t, ALICE, lotId, 110, 2000);

    const after = await snapshot(t, lotId);
    expect(after.lot?.currentPrice).toBe(110);
    expect(after.lot?.winnerId).toBe(ALICE);
  });

  it("leaves a winning bid and its proxy standing until someone else bids", async () => {
    const t = makeContext();
    const { lotId } = await seed(t);
    await bid(t, BOB, lotId, 100, 1000);
    const before = await snapshot(t, lotId);

    await suspend(t, BOB);

    expect(await snapshot(t, lotId)).toEqual(before);
  });
});

describe("lot submission while suspended", () => {
  it("refuses to send a draft, or a not-approved lot again", async () => {
    const t = makeContext();
    const { categoryId } = await seed(t);
    const lotId = await completeDraft(t, categoryId);
    await suspend(t, SELLER);
    const submit = () =>
      as(t, SELLER).mutation(api.lots.mutations.lifecycle.submitLotForReview, {
        lotId,
      });

    await expect(submit()).rejects.toThrow(SEND_REFUSED);

    await t.run((ctx) =>
      ctx.db.patch("lots", lotId, {
        status: "rejected",
        rejectionReason: "Blurry",
        reviewDecision: "returned",
        rejectedAt: Date.now(),
      })
    );
    await expect(submit()).rejects.toThrow(SEND_REFUSED);
    const lot = await t.run((ctx) => ctx.db.get("lots", lotId));
    expect(lot).toMatchObject({
      status: "rejected",
      rejectionReason: "Blurry",
    });
  });

  it("refuses to create and send in one step, inserting nothing", async () => {
    const t = makeContext();
    const { categoryId } = await seed(t);
    const fields = await lotFields(t, categoryId);
    await suspend(t, SELLER);
    const count = () =>
      t.run(async (ctx) => (await ctx.db.query("lots").collect()).length);
    const before = await count();
    tick();

    await expect(
      as(t, SELLER).mutation(api.auctions.mutations.create.createLot, {
        ...fields,
        title: "Second tractor",
        location: "Malmesbury",
        description: "",
        conditionChecklist: {
          engine: true,
          hydraulics: true,
          tires: true,
          serviceHistory: true,
        },
      })
    ).rejects.toThrow(SEND_REFUSED);
    expect(await count()).toBe(before);
  });

  it("sends the lot once the account is restored", async () => {
    const t = makeContext();
    const { categoryId } = await seed(t);
    const lotId = await completeDraft(t, categoryId);
    await suspend(t, SELLER);
    await restore(t, SELLER);

    await expect(
      as(t, SELLER).mutation(api.lots.mutations.lifecycle.submitLotForReview, {
        lotId,
      })
    ).resolves.toEqual({ success: true });
  });
});

describe("what each side sees", () => {
  it("does not tell a suspended user they can list after ID approval", async () => {
    const t = makeContext();
    await seed(t);
    await suspend(t, ALICE);

    await as(t, ADMIN).mutation(api.admin.kyc.reviewKYC, {
      userId: ALICE,
      decision: "approve",
    });

    const messages = await t.run(async (ctx) =>
      (await ctx.db.query("notifications").collect()).map((n) => n.message)
    );
    expect(messages).toEqual(["Your verification is complete."]);
  });

  it("tells the suspended buyer through the bid state, without the reason", async () => {
    const t = makeContext();
    await seed(t);
    await suspend(t, ALICE);

    await expect(
      as(t, ALICE).query(api.registration.getMyBidEligibility)
    ).resolves.toEqual({ kind: "suspended" });
    const registration = await as(t, ALICE).query(
      api.registration.getMyRegistration
    );
    expect(registration?.eligibility).toEqual({ kind: "suspended" });
    const mine = await as(t, ALICE).query(api.users.getMyProfile);
    expect(mine?.profile).not.toHaveProperty("suspensionReason");
    expect(mine?.profile).not.toHaveProperty("suspendedBy");
    expect(mine?.profile).not.toHaveProperty("suspendedAt");
  });

  it("shows the state and reason to admins on the users list", async () => {
    const t = makeContext();
    await seed(t);
    await suspend(t, ALICE);

    const { page } = await as(t, ADMIN).query(api.users.listAllProfiles, {
      userId: ALICE,
      paginationOpts: { numItems: 10, cursor: null },
    });

    expect(page[0]).toMatchObject({
      suspendedAt: expect.any(Number),
      suspensionReason: REASON,
    });
    const kyc = await as(t, ADMIN).mutation(api.users.getProfileForKYC, {
      userId: ALICE,
    });
    expect(kyc).not.toHaveProperty("suspensionReason");
  });
});
