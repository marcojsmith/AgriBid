/// <reference types="vite/client" />

/**
 * The lot a buyer started registering from: what may be stored, when the
 * status page and the approval notices lead back to it, and when they don't.
 */

import { beforeEach, describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import schema from "./schema";
import type { Doc, Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.*s");

const BUYER = "buyer-1";
const SELLER = "seller-1";
const HOUR = 60 * 60 * 1000;

type LotName =
  | "open"
  | "upcoming"
  | "second"
  | "ended"
  | "sold"
  | "draftSale"
  | "hidden"
  | "pending"
  | "unnumbered";
type Ids = Record<LotName, Id<"lots">>;

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

/**
 * Seeds an unregistered buyer and one lot of every kind.
 *
 * @param t - Test context
 * @returns The lot ids
 */
async function seed(t: TestContext): Promise<Ids> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    for (const [userId, role] of [
      [BUYER, "buyer"],
      [SELLER, "seller"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        isVerified: false,
        createdAt: now,
        updatedAt: now,
      });
    }
    const sale = async (
      status: "published" | "draft",
      startTime: number,
      endTime: number
    ) =>
      await ctx.db.insert("auctions", {
        title: "Sale",
        status,
        startTime,
        endTime,
        createdBy: "admin-1",
        createdAt: now,
        updatedAt: now,
      });
    const live = await sale("published", now - HOUR, now + HOUR);
    const later = await sale("published", now + HOUR, now + 2 * HOUR);
    const over = await sale("published", now - 2 * HOUR, now - HOUR);
    const draft = await sale("draft", now - HOUR, now + HOUR);

    const lot = async (extra: Partial<Doc<"lots">>) =>
      await ctx.db.insert("lots", {
        title: "Tractor",
        make: "John Deere",
        model: "8R",
        year: 2020,
        operatingHours: 100,
        location: "Malmesbury",
        reservePrice: 300,
        startingPrice: 100,
        currentPrice: 200,
        minIncrement: 10,
        sellerId: SELLER,
        status: "assigned",
        images: { front: "https://img.example/front.jpg" },
        ...extra,
      });
    return {
      open: await lot({ auctionId: live, lotNumber: 52 }),
      upcoming: await lot({ auctionId: later, lotNumber: 7 }),
      second: await lot({ auctionId: live, lotNumber: 60 }),
      ended: await lot({ auctionId: over, lotNumber: 1 }),
      sold: await lot({ auctionId: live, lotNumber: 2, status: "sold" }),
      draftSale: await lot({ auctionId: draft, lotNumber: 3 }),
      hidden: await lot({ status: "pending_review", hiddenByFlags: true }),
      pending: await lot({ status: "pending_review" }),
      unnumbered: await lot({ auctionId: live }),
    };
  });
}

/**
 * Reads the buyer's profile row.
 *
 * @param t - Test context
 * @returns The profile
 */
async function buyerProfile(t: TestContext): Promise<Doc<"profiles">> {
  return await t.run(async (ctx) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", BUYER))
      .unique();
    if (!profile) throw new Error("no buyer");
    return profile;
  });
}

/**
 * Sets fields on the buyer's profile.
 *
 * @param t - Test context
 * @param patch - The fields
 */
async function patchBuyer(
  t: TestContext,
  patch: Partial<Doc<"profiles">>
): Promise<void> {
  const { _id } = await buyerProfile(t);
  await t.run(async (ctx) => {
    await ctx.db.patch("profiles", _id, patch);
  });
}

/**
 * Turns the deposit setting on or off.
 *
 * @param t - Test context
 * @param enabled - Whether a deposit is required
 */
async function setDeposit(t: TestContext, enabled: boolean): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("settings", {
      key: "deposit_enabled",
      value: enabled,
      updatedAt: Date.now(),
    });
  });
}

/**
 * Inserts a registration notice for the buyer.
 *
 * @param t - Test context
 * @param eventKey - Which event the notice is about
 */
async function addNotice(t: TestContext, eventKey: string): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("notifications", {
      recipientId: BUYER,
      kind: "registrationUpdate",
      category: "account",
      type: "success",
      title: "Documents approved",
      message: "You can bid.",
      link: "/register/status",
      target: { type: "registration" },
      eventKey,
      isRead: false,
      createdAt: Date.now(),
    });
  });
}

describe("registration lot", () => {
  let t: TestContext;
  let ids: Ids;
  const buyer = () => t.withIdentity({ subject: BUYER });
  const remember = async (lotId: string) => {
    await buyer().mutation(api.registration.rememberMyRegistrationLot, {
      lotId,
    });
  };
  const returnLot = async () =>
    (await buyer().query(api.registration.getMyRegistration, {}))?.returnLot;
  const notice = async () => {
    const rows = await buyer().query(api.notifications.listInbox, {
      filter: "all",
      paginationOpts: { numItems: 10, cursor: null, id: 1 },
    });
    return rows.page[0];
  };

  beforeEach(async () => {
    t = createTestContext();
    ids = await seed(t);
  });

  it("is absent until the buyer starts from a lot", async () => {
    expect(await returnLot()).toBeNull();
  });

  it("stores a lot the buyer may see, and a later one replaces it", async () => {
    await remember(ids.open);
    expect((await buyerProfile(t)).registrationLotId).toBe(ids.open);
    expect(await returnLot()).toEqual({
      state: "open",
      lotId: ids.open,
      lotNumber: 52,
    });

    await remember(ids.second);
    expect((await buyerProfile(t)).registrationLotId).toBe(ids.second);
  });

  it("accepts a lot of a sale that has not opened yet", async () => {
    await remember(ids.upcoming);
    expect(await returnLot()).toMatchObject({ state: "open" });
  });

  it.each(["draftSale", "hidden", "pending"] as const)(
    "refuses a lot the buyer may not see: %s",
    async (name) => {
      await remember(ids.open);
      await remember(ids[name]);
      expect((await buyerProfile(t)).registrationLotId).toBe(ids.open);
    }
  );

  it.each(["https://evil.example", "//evil.example", "/auction/x", "nonsense"])(
    "stores nothing for %s",
    async (value) => {
      await remember(value);
      expect((await buyerProfile(t)).registrationLotId).toBeUndefined();
    }
  );

  it("refuses a signed-out caller", async () => {
    await expect(
      t.mutation(api.registration.rememberMyRegistrationLot, {
        lotId: ids.open,
      })
    ).rejects.toThrow();
  });

  it.each(["ended", "sold"] as const)(
    "reports a lot that has closed as gone: %s",
    async (name) => {
      await remember(ids[name]);
      expect(await returnLot()).toEqual({ state: "gone" });
    }
  );

  it("reports a lot hidden since it was stored as gone", async () => {
    await remember(ids.open);
    await t.run(async (ctx) => {
      await ctx.db.patch("lots", ids.open, { hiddenByFlags: true });
    });
    expect(await returnLot()).toEqual({ state: "gone" });
  });

  it("keeps the stored lot out of getMyProfile", async () => {
    await remember(ids.open);
    const me = await buyer().query(api.users.getMyProfile, {});
    expect(me?.profile).not.toHaveProperty("registrationLotId");
  });

  describe.each([true, false])("approval notice, deposit on: %s", (deposit) => {
    beforeEach(async () => {
      await setDeposit(t, deposit);
      await remember(ids.open);
      await patchBuyer(t, { isVerified: true });
      if (deposit) {
        await t.run(async (ctx) => {
          await ctx.db.insert("registrationDeposits", {
            userId: BUYER,
            reference: "AB-7K3F2",
            status: "received",
            amount: 5000,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
        });
      }
    });

    it.each(["docs-approved:d1:1", "deposit-received:d1:1"])(
      "offers Bid on Lot 52 for %s",
      async (eventKey) => {
        await addNotice(t, eventKey);
        expect((await notice())?.action).toEqual({
          label: "Bid on Lot 52",
          href: `/auction/${ids.open}`,
        });
      }
    );

    it("offers See sales once the lot has closed", async () => {
      await t.run(async (ctx) => {
        await ctx.db.patch("lots", ids.open, { status: "sold" });
      });
      await addNotice(t, "docs-approved:d1:1");
      expect((await notice())?.action).toEqual({
        label: "See sales",
        href: "/",
      });
    });

    it("says 'Bid on lot' for a lot without a number", async () => {
      await remember(ids.unnumbered);
      await addNotice(t, "docs-approved:d1:1");
      expect((await notice())?.action?.label).toBe("Bid on lot");
    });

    it("leaves a rejection notice pointing at the status page", async () => {
      await addNotice(t, "doc-rejected:d1:1");
      const row = await notice();
      expect(row?.action).toBeUndefined();
      expect(row?.link).toBe("/register/status");
    });

    it("leaves a suspended buyer on the status page", async () => {
      await patchBuyer(t, {
        suspendedAt: Date.now(),
        suspendedBy: "admin-1",
        suspensionReason: "Test",
      });
      await addNotice(t, "docs-approved:d1:1");
      expect((await notice())?.action).toBeUndefined();
    });
  });

  it("keeps the notice on the status page while the deposit is outstanding", async () => {
    await setDeposit(t, true);
    await remember(ids.open);
    await patchBuyer(t, { isVerified: true });
    await addNotice(t, "docs-approved:d1:1");
    const row = await notice();
    expect(row?.action).toBeUndefined();
    expect(row?.link).toBe("/register/status");
  });

  it("adds no action when no lot was stored", async () => {
    await patchBuyer(t, { isVerified: true });
    await addNotice(t, "docs-approved:d1:1");
    expect((await notice())?.action).toBeUndefined();
  });
});
