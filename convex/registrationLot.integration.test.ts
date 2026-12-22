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
const ADMIN = "admin-1";
const UPLOADED_AT = 1_700_000_000_000;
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
      [ADMIN, "admin"],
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
      // Assigned in a live sale, so the flag is the only thing hiding it.
      hidden: await lot({ auctionId: live, hiddenByFlags: true }),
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
 * Submits the buyer's ID documents and has an admin approve all of them, which
 * sends the real "Documents approved" notice.
 *
 * @param t - Test context
 */
async function approveDocuments(t: TestContext): Promise<void> {
  await patchBuyer(t, {
    idType: "sa_id",
    kycStatus: "pending",
    registrationSubmittedAt: Date.now(),
  });
  const documentIds = await t.run(async (ctx) => {
    const inserted: Id<"registrationDocuments">[] = [];
    for (const kind of ["id_front", "id_back", "proof_of_address"] as const) {
      inserted.push(
        await ctx.db.insert("registrationDocuments", {
          userId: BUYER,
          kind,
          storageId: await ctx.storage.store(new Blob(["x"])),
          fileName: `${kind}.jpg`,
          fileSize: 1,
          contentType: "image/jpeg",
          encrypted: true,
          status: "pending",
          uploadedAt: UPLOADED_AT,
        })
      );
    }
    return inserted;
  });
  for (const documentId of documentIds) {
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.registration.reviewDocument, {
        documentId,
        decision: "approve",
        expectedUploadedAt: UPLOADED_AT,
      });
  }
}

/**
 * Has an admin record the buyer's deposit, which sends the real "Deposit
 * received" notice.
 *
 * @param t - Test context
 */
async function receiveDeposit(t: TestContext): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("registrationDeposits", {
      userId: BUYER,
      reference: "AB-7K3F2",
      status: "paid_claimed",
      amount: 5000,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  });
  await t
    .withIdentity({ subject: ADMIN })
    .mutation(api.admin.registration.markDepositReceived, {
      userId: BUYER,
      receivedAmount: 5000,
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
  const notice = async (title = "Documents approved") => {
    const rows = await buyer().query(api.notifications.listInbox, {
      filter: "all",
      paginationOpts: { numItems: 10, cursor: null, id: 1 },
    });
    return rows.page.find((row) => row.title === title);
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
      started: true,
    });

    await remember(ids.second);
    expect((await buyerProfile(t)).registrationLotId).toBe(ids.second);
  });

  it("accepts a lot of a sale that has not opened yet", async () => {
    await remember(ids.upcoming);
    expect(await returnLot()).toMatchObject({
      state: "open",
      started: false,
    });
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

  it("reports a deleted lot as gone", async () => {
    await remember(ids.open);
    await t.run(async (ctx) => {
      await ctx.db.delete("lots", ids.open);
    });
    expect(await returnLot()).toEqual({ state: "gone" });
  });

  it("reports a lot whose sale went back to draft as gone", async () => {
    await remember(ids.open);
    await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", ids.open);
      if (!lot?.auctionId) throw new Error("no sale");
      await ctx.db.patch("auctions", lot.auctionId, { status: "draft" });
    });
    expect(await returnLot()).toEqual({ state: "gone" });
  });

  it("keeps the stored lot out of getMyProfile", async () => {
    await remember(ids.open);
    const me = await buyer().query(api.users.getMyProfile, {});
    expect(me?.profile).not.toHaveProperty("registrationLotId");
  });

  describe.each([true, false])("approval notice, deposit on: %s", (deposit) => {
    const titles = deposit
      ? ["Documents approved", "Deposit received"]
      : ["Documents approved"];
    /** Takes the buyer all the way to being able to bid. */
    const clear = async () => {
      await approveDocuments(t);
      if (deposit) await receiveDeposit(t);
    };

    beforeEach(async () => {
      await setDeposit(t, deposit);
      await remember(ids.open);
    });

    it("says they are approved and offers Bid on Lot 52", async () => {
      await clear();
      for (const title of titles) {
        const row = await notice(title);
        expect(row?.message).toBe("You're approved to bid.");
        expect(row?.action).toEqual({
          label: "Bid on Lot 52",
          href: `/auction/${ids.open}`,
        });
      }
    });

    it("says View Lot 7 before that sale opens", async () => {
      await remember(ids.upcoming);
      await clear();
      const row = await notice();
      expect(row?.message).toBe("You're approved to bid.");
      expect(row?.action).toEqual({
        label: "View Lot 7",
        href: `/auction/${ids.upcoming}`,
      });
    });

    it("offers See sales once the lot has closed", async () => {
      await clear();
      await t.run(async (ctx) => {
        await ctx.db.patch("lots", ids.open, { status: "sold" });
      });
      expect((await notice())?.action).toEqual({
        label: "See sales",
        href: "/",
      });
    });

    it("says 'Bid on lot' for a lot without a number", async () => {
      await remember(ids.unnumbered);
      await clear();
      expect((await notice())?.action?.label).toBe("Bid on lot");
    });

    it("leaves a suspended buyer on the status page", async () => {
      await clear();
      await patchBuyer(t, {
        suspendedAt: Date.now(),
        suspendedBy: ADMIN,
        suspensionReason: "Test",
      });
      const row = await notice();
      expect(row?.action).toBeUndefined();
      expect(row?.message).not.toBe("You're approved to bid.");
    });
  });

  it("leaves a rejection notice as sent", async () => {
    await remember(ids.open);
    await patchBuyer(t, {
      idType: "sa_id",
      registrationSubmittedAt: Date.now(),
    });
    const documentId = await t.run(async (ctx) =>
      ctx.db.insert("registrationDocuments", {
        userId: BUYER,
        kind: "id_front",
        storageId: await ctx.storage.store(new Blob(["x"])),
        fileName: "id.jpg",
        fileSize: 1,
        contentType: "image/jpeg",
        encrypted: true,
        status: "pending",
        uploadedAt: UPLOADED_AT,
      })
    );
    await t
      .withIdentity({ subject: ADMIN })
      .mutation(api.admin.registration.reviewDocument, {
        documentId,
        decision: "reject",
        reason: "Blurry",
        expectedUploadedAt: UPLOADED_AT,
      });
    const row = await notice("Replace your ID front");
    expect(row?.message).toBe("Blurry");
    expect(row?.action).toBeUndefined();
    expect(row?.link).toBe("/register/status");
  });

  it("keeps the notice as sent while the deposit is outstanding", async () => {
    await setDeposit(t, true);
    await remember(ids.open);
    await approveDocuments(t);
    const row = await notice();
    expect(row?.message).toBe(
      "You can bid once your deposit is received. You don't need the deposit to send lots for approval."
    );
    expect(row?.action).toBeUndefined();
    expect(row?.link).toBe("/register/status");
  });

  it("updates the message but adds no action when no lot was stored", async () => {
    await setDeposit(t, false);
    await approveDocuments(t);
    const row = await notice();
    expect(row?.message).toBe("You're approved to bid.");
    expect(row?.action).toBeUndefined();
  });
});
