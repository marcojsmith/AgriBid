/// <reference types="vite/client" />

/**
 * `profiles.registrationClearedAt`: written once when a submitted
 * registration first clears (documents, and the deposit when it is on), plus
 * the backfill for accounts that cleared before it was recorded.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const ADMIN = "user_admin";
const BUYER = "user_buyer";
const CLOCK = Date.UTC(2026, 11, 2, 10);
const HOUR = 60 * 60 * 1000;

const makeContext = () => convexTest(schema, modules);
type Ctx = ReturnType<typeof makeContext>;
const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(CLOCK);
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Inserts a profile.
 *
 * @param t - Test context
 * @param userId - The user
 * @param overrides - Field overrides
 */
async function insertProfile(
  t: Ctx,
  userId: string,
  overrides: Partial<Doc<"profiles">> = {}
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId,
      role: "buyer",
      isVerified: false,
      createdAt: CLOCK,
      updatedAt: CLOCK,
      ...overrides,
    });
  });
}

/**
 * Reads a profile.
 *
 * @param t - Test context
 * @param userId - The user
 * @returns The profile
 */
async function profileOf(t: Ctx, userId: string) {
  return await t.run((ctx) =>
    ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .unique()
  );
}

/**
 * Sets the deposit setting (it is on when nothing is stored).
 *
 * @param t - Test context
 * @param value - Whether a deposit is required
 */
async function setDeposit(t: Ctx, value: boolean) {
  await t.run(async (ctx) => {
    await ctx.db.insert("settings", {
      key: "deposit_enabled",
      value,
      updatedAt: CLOCK,
    });
  });
}

/**
 * Inserts a deposit row.
 *
 * @param t - Test context
 * @param userId - The user
 * @param overrides - Field overrides
 */
async function insertDeposit(
  t: Ctx,
  userId: string,
  overrides: Partial<Doc<"registrationDeposits">> = {}
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("registrationDeposits", {
      userId,
      reference: `AB-${userId}`,
      status: "awaiting",
      amount: 5000,
      createdAt: CLOCK,
      updatedAt: CLOCK,
      ...overrides,
    });
  });
}

/**
 * Seeds an admin and a buyer whose passport registration is submitted, with
 * both documents pending.
 *
 * @param t - Test context
 * @returns The document ids
 */
async function seedSubmitted(t: Ctx): Promise<Id<"registrationDocuments">[]> {
  await insertProfile(t, ADMIN, { role: "admin", isVerified: true });
  await insertProfile(t, BUYER, {
    idType: "passport",
    registrationSubmittedAt: CLOCK,
    kycStatus: "pending",
  });
  return await t.run(async (ctx) => {
    const ids: Id<"registrationDocuments">[] = [];
    for (const kind of ["passport_photo", "proof_of_address"] as const) {
      ids.push(
        await ctx.db.insert("registrationDocuments", {
          userId: BUYER,
          kind,
          storageId: await ctx.storage.store(new Blob([kind])),
          fileName: `${kind}.jpg`,
          fileSize: 10,
          contentType: "image/jpeg",
          status: "pending",
          uploadedAt: CLOCK,
        })
      );
    }
    return ids;
  });
}

/**
 * Approves documents as the admin.
 *
 * @param t - Test context
 * @param ids - Documents to approve
 */
async function approve(t: Ctx, ids: Id<"registrationDocuments">[]) {
  for (const documentId of ids) {
    await as(t, ADMIN).mutation(api.admin.registration.reviewDocument, {
      documentId,
      decision: "approve",
      expectedUploadedAt: CLOCK,
    });
  }
}

describe("first clearance", () => {
  it("is written when the last document is approved and no deposit is needed", async () => {
    const t = makeContext();
    const [first, second] = await seedSubmitted(t);
    await setDeposit(t, false);
    await approve(t, [first]);
    expect((await profileOf(t, BUYER))?.registrationClearedAt).toBeUndefined();
    vi.setSystemTime(CLOCK + HOUR);
    await approve(t, [second]);
    expect((await profileOf(t, BUYER))?.registrationClearedAt).toBe(
      CLOCK + HOUR
    );
  });

  it("waits for the deposit when one is required", async () => {
    const t = makeContext();
    const ids = await seedSubmitted(t);
    await setDeposit(t, true);
    await insertDeposit(t, BUYER);
    await approve(t, ids);
    expect((await profileOf(t, BUYER))?.registrationClearedAt).toBeUndefined();
    vi.setSystemTime(CLOCK + HOUR);
    await as(t, ADMIN).mutation(api.admin.registration.markDepositReceived, {
      userId: BUYER,
      receivedAmount: 5000,
    });
    expect((await profileOf(t, BUYER))?.registrationClearedAt).toBe(
      CLOCK + HOUR
    );
  });

  it("is never overwritten", async () => {
    const t = makeContext();
    const ids = await seedSubmitted(t);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", BUYER))
        .unique();
      if (row) {
        await ctx.db.patch("profiles", row._id, { registrationClearedAt: 0 });
      }
    });
    await approve(t, ids);
    expect((await profileOf(t, BUYER))?.registrationClearedAt).toBe(0);
  });

  it("is written when a cancelled refund request makes a buyer eligible", async () => {
    const t = makeContext();
    await insertProfile(t, BUYER, {
      isVerified: true,
      registrationSubmittedAt: CLOCK,
    });
    await setDeposit(t, true);
    await insertDeposit(t, BUYER, { status: "refund_requested" });
    await as(t, BUYER).mutation(
      api.registration.cancelDepositRefundRequest,
      {}
    );
    expect((await profileOf(t, BUYER))?.registrationClearedAt).toBe(CLOCK);
  });

  it.each([
    ["verifyUser", "submitted"],
    ["reviewKYC", "submitted"],
    ["verifyUser", "never submitted"],
  ])("%s on a registration %s", async (path, state) => {
    const t = makeContext();
    await setDeposit(t, false);
    await insertProfile(t, ADMIN, { role: "admin", isVerified: true });
    await insertProfile(
      t,
      BUYER,
      state === "submitted" ? { registrationSubmittedAt: CLOCK } : {}
    );
    if (path === "verifyUser") {
      await as(t, ADMIN).mutation(api.users.verifyUser, { userId: BUYER });
    } else {
      await as(t, ADMIN).mutation(api.admin.kyc.reviewKYC, {
        userId: BUYER,
        decision: "approve",
      });
    }
    expect((await profileOf(t, BUYER))?.registrationClearedAt).toBe(
      state === "submitted" ? CLOCK : undefined
    );
  });

  it("is written for buyers waiting on a deposit when the deposit is switched off", async () => {
    const t = makeContext();
    await insertProfile(t, ADMIN, { role: "admin", isVerified: true });
    await insertProfile(t, BUYER, {
      isVerified: true,
      registrationSubmittedAt: CLOCK,
    });
    await insertProfile(t, "user_unsubmitted", { isVerified: true });
    await setDeposit(t, true);
    vi.setSystemTime(CLOCK + HOUR);
    await as(t, ADMIN).mutation(
      api.admin.platformSettings.updateRegistrationDeposit,
      { enabled: false, amount: 5000, refundDays: 7 }
    );
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await profileOf(t, BUYER))?.registrationClearedAt).toBeGreaterThan(
      CLOCK
    );
    expect(
      (await profileOf(t, "user_unsubmitted"))?.registrationClearedAt
    ).toBeUndefined();
  });

  it("does not break the profile queries", async () => {
    const t = makeContext();
    await insertProfile(t, BUYER, { registrationClearedAt: CLOCK });
    const mine = await as(t, BUYER).query(api.users.getMyProfile, {});
    expect(mine?.profile).not.toBeNull();
    expect(mine?.profile).not.toHaveProperty("registrationClearedAt");
  });
});

describe("backfillRegistrationCleared", () => {
  /**
   * Runs the backfill to the end.
   *
   * @param t - Test context
   */
  async function backfill(t: Ctx) {
    await t.mutation(internal.migrations.backfillRegistrationCleared, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  }

  /**
   * Reads the tracking marker.
   *
   * @param t - Test context
   * @returns Its value, or undefined
   */
  async function since(t: Ctx) {
    const row = await t.run((ctx) =>
      ctx.db
        .query("settings")
        .withIndex("by_key", (q) => q.eq("key", "registration_tracking_since"))
        .unique()
    );
    return row?.value;
  }

  it("marks every already-approved account with 0 and records when tracking began", async () => {
    const t = makeContext();
    // Deposit on: an approved buyer with none may still have bid while it was off.
    await setDeposit(t, true);
    await insertProfile(t, "unpaid", { isVerified: true });
    await insertProfile(t, "unverified");
    await insertProfile(t, "stamped", {
      isVerified: true,
      registrationClearedAt: 123,
    });
    // More than one page.
    for (let i = 0; i < 120; i++) await insertProfile(t, `other_${String(i)}`);

    await backfill(t);

    const value = async (userId: string) =>
      (await profileOf(t, userId))?.registrationClearedAt;
    expect(await value("unpaid")).toBe(0);
    expect(await value("unverified")).toBeUndefined();
    expect(await value("stamped")).toBe(123);
    expect(await since(t)).toBeGreaterThanOrEqual(CLOCK);
  });

  it("writes nothing when run again after tracking began", async () => {
    const t = makeContext();
    await backfill(t);
    // Approved since, and still waiting on a deposit: must stay countable.
    await insertProfile(t, "awaiting_deposit", { isVerified: true });
    await backfill(t);
    expect(
      (await profileOf(t, "awaiting_deposit"))?.registrationClearedAt
    ).toBeUndefined();
  });

  it("is idempotent: a second run keeps the dates and the marker", async () => {
    const t = makeContext();
    await insertProfile(t, "verified", { isVerified: true });
    await backfill(t);
    const first = await since(t);
    vi.setSystemTime(CLOCK + HOUR);
    await backfill(t);
    expect(await since(t)).toBe(first);
    expect((await profileOf(t, "verified"))?.registrationClearedAt).toBe(0);
  });
});
