/// <reference types="vite/client" />

/**
 * Integration coverage (real in-memory Convex backend) for `setup:makeAdmin`,
 * the only way to create the first admin of a deployment.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const EMAIL = "owner@example.com";

const createTestContext = () => convexTest(schema, modules);
type TestContext = ReturnType<typeof createTestContext>;

/**
 * Inserts a buyer, unverified unless `extra` says otherwise, with the given e-mail.
 *
 * @param t - The convex-test context.
 * @param userId - The profile's user id.
 * @param extra - Extra fields.
 * @param extra.suspendedAt - When the account was suspended.
 * @param extra.isVerified - Whether the account is already verified.
 * @returns The profile id.
 */
async function insertProfile(
  t: TestContext,
  userId = "user_owner",
  extra: { suspendedAt?: number; isVerified?: boolean } = {}
) {
  return await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      email: EMAIL,
      role: "buyer",
      isVerified: false,
      createdAt: 1,
      updatedAt: 1,
      ...extra,
    })
  );
}

const profiles = (t: TestContext) =>
  t.run((ctx) => ctx.db.query("profiles").collect());
const verifiedCount = (t: TestContext) =>
  t.run(async (ctx) => {
    const counter = await ctx.db
      .query("counters")
      .withIndex("by_name", (q) => q.eq("name", "profiles"))
      .unique();
    return counter?.verified ?? 0;
  });
const auditLogs = (t: TestContext) =>
  t.run((ctx) => ctx.db.query("auditLogs").collect());

describe("setup.makeAdmin", () => {
  it("makes the one matching profile a verified admin and audits it", async () => {
    const t = createTestContext();
    const id = await insertProfile(t);

    await expect(
      t.mutation(internal.setup.makeAdmin, { email: EMAIL })
    ).resolves.toEqual({ userId: "user_owner", changed: true });

    expect(await profiles(t)).toMatchObject([
      { _id: id, role: "admin", isVerified: true },
    ]);
    const logs = await auditLogs(t);
    expect(logs).toMatchObject([
      {
        adminId: "SYSTEM",
        action: "promote_to_admin",
        targetId: id,
        targetType: "user_profile",
      },
    ]);
    expect(logs[0].details).toContain("ow***@example.com");
    expect(logs[0].details).not.toContain(EMAIL);
  });

  it("counts a newly verified account once, however often it runs", async () => {
    const t = createTestContext();
    await insertProfile(t);

    await t.mutation(internal.setup.makeAdmin, { email: EMAIL });
    await t.mutation(internal.setup.makeAdmin, { email: EMAIL });

    expect(await verifiedCount(t)).toBe(1);
  });

  it("does not count an account that was already verified", async () => {
    const t = createTestContext();
    await insertProfile(t, "user_owner", { isVerified: true });

    await t.mutation(internal.setup.makeAdmin, { email: EMAIL });

    expect((await profiles(t))[0].role).toBe("admin");
    expect(await verifiedCount(t)).toBe(0);
  });

  it("is harmless when run twice", async () => {
    const t = createTestContext();
    await insertProfile(t);
    await t.mutation(internal.setup.makeAdmin, { email: EMAIL });
    const after = await profiles(t);

    await expect(
      t.mutation(internal.setup.makeAdmin, { email: EMAIL })
    ).resolves.toEqual({ userId: "user_owner", changed: false });

    expect(await profiles(t)).toEqual(after);
    expect(await auditLogs(t)).toHaveLength(1);
  });

  it("refuses an address with no profile", async () => {
    const t = createTestContext();

    await expect(
      t.mutation(internal.setup.makeAdmin, { email: EMAIL })
    ).rejects.toThrow("No profile has that e-mail");
  });

  it("refuses an address shared by two profiles", async () => {
    const t = createTestContext();
    await insertProfile(t, "user_one");
    await insertProfile(t, "user_two");

    await expect(
      t.mutation(internal.setup.makeAdmin, { email: EMAIL })
    ).rejects.toThrow("More than one profile");

    expect((await profiles(t)).map((p) => p.role)).toEqual(["buyer", "buyer"]);
  });

  it("refuses a suspended account", async () => {
    const t = createTestContext();
    await insertProfile(t, "user_owner", { suspendedAt: 1 });

    await expect(
      t.mutation(internal.setup.makeAdmin, { email: EMAIL })
    ).rejects.toThrow("Restore this account");

    expect(await profiles(t)).toMatchObject([
      { role: "buyer", isVerified: false },
    ]);
    expect(await auditLogs(t)).toHaveLength(0);
  });
});
