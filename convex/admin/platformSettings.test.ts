/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "../_generated/api";
import { MAX_MIN_PHOTOS_PER_LOT, MAX_PROCLAIMED_HOLIDAYS } from "../constants";
import { REQUIRED_PHOTO_ANGLES } from "../lib/lotSpecs";
import schema from "../schema";
import { getMinPhotosPerLot } from "./platformSettings";

const globbedModules = import.meta.glob("../**/*.*s");

/**
 * `import.meta.glob` rewrites matches inside this directory to `./`-prefixed
 * keys; rebase them onto the `../` root convex-test derives from `_generated`.
 */
const modules: Record<string, () => Promise<unknown>> = Object.fromEntries(
  Object.entries(globbedModules).map(([path, load]) => [
    path.startsWith("./") ? `../admin/${path.slice(2)}` : path,
    load,
  ])
);

const ADMIN = "user_admin";
const BUYER = "user_buyer";

type TestContext = ReturnType<typeof makeContext>;

/**
 * Builds a convex-test backend with an admin and a buyer profile.
 *
 * @returns The test context
 */
function makeContext() {
  return convexTest(schema, modules);
}

/**
 * Seeds the admin and buyer profiles.
 *
 * @param t - Test context
 * @param depositEnabled - Explicit policy when the test requires one
 */
async function seed(t: TestContext, depositEnabled?: boolean): Promise<void> {
  await t.run(async (ctx) => {
    const now = Date.now();
    if (depositEnabled !== undefined) {
      await ctx.db.insert("settings", {
        key: "deposit_enabled",
        value: depositEnabled,
        updatedAt: now,
      });
    }
    for (const [userId, role] of [
      [ADMIN, "admin"],
      [BUYER, "buyer"],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        name: userId,
        role,
        isVerified: true,
        kycStatus: "verified",
        createdAt: now,
        updatedAt: now,
      });
    }
  });
}

const asAdmin = (t: TestContext) => t.withIdentity({ subject: ADMIN });

/**
 * Counts audit rows for a target.
 *
 * @param t - Test context
 * @param targetId - Audit target id
 * @returns Number of matching rows
 */
async function audits(t: TestContext, targetId: string): Promise<number> {
  return await t.run(async (ctx) => {
    const rows = await ctx.db.query("auditLogs").collect();
    return rows.filter(
      (r) => r.targetId === targetId && r.action === "UPDATE_SETTING"
    ).length;
  });
}

describe("getPlatformSettings", () => {
  it("returns defaults for anonymous visitors when nothing is stored", async () => {
    const t = makeContext();
    expect(
      await t.query(api.admin.platformSettings.getPlatformSettings, {})
    ).toEqual({
      buyerPremiumPct: 12,
      deposit: { enabled: true, amount: 5000, refundDays: 3 },
      sellerCosts: { commissionPct: 8, payoutDays: 7 },
      financeContact: { name: null, company: null, phone: null },
      pushRemindersEnabled: false,
      watchAlertsEnabled: false,
      sellerPagesShowSoldLots: true,
      minPhotosPerLot: 8,
      approvalBusinessDays: 2,
    });
  });

  it("falls back to defaults for invalid stored values", async () => {
    const t = makeContext();
    await t.run(async (ctx) => {
      const bad: [string, string | number | boolean][] = [
        ["buyer_premium_pct", 250],
        ["deposit_enabled", "yes"],
        ["deposit_amount", 12.5],
        ["deposit_refund_days", 99],
        ["seller_commission_pct", -1],
        ["seller_payout_days", 0],
        ["push_reminders_enabled", 1],
        ["min_photos_per_lot", 100],
        ["lot_approval_business_days", 1.5],
        ["finance_contact_name", 5],
      ];
      for (const [key, value] of bad) {
        await ctx.db.insert("settings", { key, value, updatedAt: 1 });
      }
    });
    const result = await t.query(
      api.admin.platformSettings.getPlatformSettings,
      {}
    );
    expect(result.buyerPremiumPct).toBe(12);
    expect(result.approvalBusinessDays).toBe(2);
    expect(result.deposit).toEqual({
      enabled: true,
      amount: 5000,
      refundDays: 3,
    });
    expect(result.sellerCosts).toEqual({
      commissionPct: 8,
      payoutDays: 7,
    });
    expect(result.pushRemindersEnabled).toBe(false);
    expect(result.minPhotosPerLot).toBe(8);
    expect(result.financeContact.name).toBeNull();
  });
});

describe("updateBuyerPremium", () => {
  it("lets an admin set the premium and audits it", async () => {
    const t = makeContext();
    await seed(t);
    await asAdmin(t).mutation(api.admin.platformSettings.updateBuyerPremium, {
      pct: 7.5,
    });
    await asAdmin(t).mutation(api.admin.platformSettings.updateBuyerPremium, {
      pct: 10,
    });
    expect(
      (await t.query(api.admin.platformSettings.getPlatformSettings, {}))
        .buyerPremiumPct
    ).toBe(10);
    expect(await audits(t, "buyer-premium")).toBe(2);
    const rows = await t.run((ctx) => ctx.db.query("settings").collect());
    expect(rows.filter((r) => r.key === "buyer_premium_pct")).toHaveLength(1);
  });

  it("rejects non-admins and anonymous callers", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      t
        .withIdentity({ subject: BUYER })
        .mutation(api.admin.platformSettings.updateBuyerPremium, { pct: 5 })
    ).rejects.toThrow();
    await expect(
      t.mutation(api.admin.platformSettings.updateBuyerPremium, { pct: 5 })
    ).rejects.toThrow();
    expect(await audits(t, "buyer-premium")).toBe(0);
  });

  it.each([-1, 101, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects %s",
    async (pct) => {
      const t = makeContext();
      await seed(t);
      await expect(
        asAdmin(t).mutation(api.admin.platformSettings.updateBuyerPremium, {
          pct,
        })
      ).rejects.toThrow("Buyer premium must be");
      expect(await audits(t, "buyer-premium")).toBe(0);
    }
  );
});

describe("updateRegistrationDeposit", () => {
  it("stores the deposit rules and audits", async () => {
    const t = makeContext();
    await seed(t);
    await asAdmin(t).mutation(
      api.admin.platformSettings.updateRegistrationDeposit,
      {
        enabled: false,
        amount: 2500,
        refundDays: 10,
      }
    );
    expect(
      (await t.query(api.admin.platformSettings.getPlatformSettings, {}))
        .deposit
    ).toEqual({
      enabled: false,
      amount: 2500,
      refundDays: 10,
    });
    expect(await audits(t, "registration-deposit")).toBe(1);
  });

  it("rejects non-admins", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      t
        .withIdentity({ subject: BUYER })
        .mutation(api.admin.platformSettings.updateRegistrationDeposit, {
          enabled: true,
          amount: 1,
          refundDays: 1,
        })
    ).rejects.toThrow();
  });

  it.each([
    [-1, 3],
    [1.5, 3],
    [1_000_001, 3],
    [Number.NaN, 3],
    [100, 0],
    [100, 31],
    [100, 2.5],
    [100, Number.POSITIVE_INFINITY],
  ])("rejects amount %s / refundDays %s", async (amount, refundDays) => {
    const t = makeContext();
    await seed(t);
    await expect(
      asAdmin(t).mutation(
        api.admin.platformSettings.updateRegistrationDeposit,
        {
          enabled: true,
          amount,
          refundDays,
        }
      )
    ).rejects.toThrow();
    expect(await audits(t, "registration-deposit")).toBe(0);
  });
});

describe("updateSellerCosts", () => {
  it("stores the seller costs and audits", async () => {
    const t = makeContext();
    await seed(t);
    await asAdmin(t).mutation(api.admin.platformSettings.updateSellerCosts, {
      commissionPct: 6.5,
      payoutDays: 14,
    });
    expect(
      (await t.query(api.admin.platformSettings.getPlatformSettings, {}))
        .sellerCosts
    ).toEqual({ commissionPct: 6.5, payoutDays: 14 });
    expect(await audits(t, "seller-costs")).toBe(1);
  });

  it("rejects non-admins", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      t
        .withIdentity({ subject: BUYER })
        .mutation(api.admin.platformSettings.updateSellerCosts, {
          commissionPct: 1,
          payoutDays: 1,
        })
    ).rejects.toThrow();
  });

  it.each([
    [101, 7],
    [-1, 7],
    [Number.NaN, 7],
    [Number.POSITIVE_INFINITY, 7],
    [8, 0],
    [8, 61],
    [8, 1.5],
  ])("rejects %s / %s", async (commissionPct, payoutDays) => {
    const t = makeContext();
    await seed(t);
    await expect(
      asAdmin(t).mutation(api.admin.platformSettings.updateSellerCosts, {
        commissionPct,
        payoutDays,
      })
    ).rejects.toThrow();
    expect(await audits(t, "seller-costs")).toBe(0);
  });
});

describe("removed listing fee (#413)", () => {
  it("leaves a stored listing fee row alone and never returns it", async () => {
    const t = makeContext();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("settings", {
        key: "seller_listing_fee",
        value: 250,
        updatedAt: 1,
      });
    });
    await asAdmin(t).mutation(api.admin.platformSettings.updateSellerCosts, {
      commissionPct: 8,
      payoutDays: 7,
    });
    const settings = await t.query(
      api.admin.platformSettings.getPlatformSettings,
      {}
    );
    expect(settings.sellerCosts).toEqual({ commissionPct: 8, payoutDays: 7 });
    const row = await t.run(async (ctx) =>
      ctx.db
        .query("settings")
        .withIndex("by_key", (q) => q.eq("key", "seller_listing_fee"))
        .unique()
    );
    expect(row).toMatchObject({ value: 250, updatedAt: 1 });
  });

  it("refuses the old argument from a stale tab and saves nothing", async () => {
    const t = makeContext();
    await seed(t);
    const staleArgs = { commissionPct: 6, listingFee: 0, payoutDays: 14 };
    await expect(
      asAdmin(t).mutation(
        api.admin.platformSettings.updateSellerCosts,
        staleArgs
      )
    ).rejects.toThrow(/listingFee/);
    expect(await audits(t, "seller-costs")).toBe(0);
    expect(
      (await t.query(api.admin.platformSettings.getPlatformSettings, {}))
        .sellerCosts
    ).toEqual({ commissionPct: 8, payoutDays: 7 });
  });
});

describe("updateFinanceContact", () => {
  it("trims, stores, audits and clears on empty", async () => {
    const t = makeContext();
    await seed(t);
    await asAdmin(t).mutation(api.admin.platformSettings.updateFinanceContact, {
      name: "  Jane  ",
      company: " AgriBid Finance ",
      phone: "+27 82 123 4567",
    });
    expect(
      (await t.query(api.admin.platformSettings.getPlatformSettings, {}))
        .financeContact
    ).toEqual({
      name: "Jane",
      company: "AgriBid Finance",
      phone: "+27 82 123 4567",
    });

    await asAdmin(t).mutation(api.admin.platformSettings.updateFinanceContact, {
      name: "",
      company: "",
      phone: "",
    });
    expect(
      (await t.query(api.admin.platformSettings.getPlatformSettings, {}))
        .financeContact
    ).toEqual({ name: null, company: null, phone: null });
    expect(await audits(t, "finance-contact")).toBe(2);
  });

  it("rejects non-admins", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      t
        .withIdentity({ subject: BUYER })
        .mutation(api.admin.platformSettings.updateFinanceContact, {
          name: "a",
          company: "b",
          phone: "",
        })
    ).rejects.toThrow();
  });

  it("rejects invalid phones and over-long fields", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      asAdmin(t).mutation(api.admin.platformSettings.updateFinanceContact, {
        name: "a",
        company: "b",
        phone: "call me",
      })
    ).rejects.toThrow("valid phone");
    await expect(
      asAdmin(t).mutation(api.admin.platformSettings.updateFinanceContact, {
        name: "x".repeat(101),
        company: "b",
        phone: "",
      })
    ).rejects.toThrow("at most 100");
    await expect(
      asAdmin(t).mutation(api.admin.platformSettings.updateFinanceContact, {
        name: "a",
        company: "y".repeat(101),
        phone: "",
      })
    ).rejects.toThrow("at most 100");
    expect(await audits(t, "finance-contact")).toBe(0);
  });
});

describe("updatePushReminders", () => {
  it("toggles the flag and audits", async () => {
    const t = makeContext();
    await seed(t);
    await asAdmin(t).mutation(api.admin.platformSettings.updatePushReminders, {
      enabled: true,
    });
    expect(
      (await t.query(api.admin.platformSettings.getPlatformSettings, {}))
        .pushRemindersEnabled
    ).toBe(true);
    expect(await audits(t, "push-reminders")).toBe(1);
  });

  it("rejects non-admins", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      t
        .withIdentity({ subject: BUYER })
        .mutation(api.admin.platformSettings.updatePushReminders, {
          enabled: true,
        })
    ).rejects.toThrow();
  });
});

describe("updateWatchAlerts", () => {
  it("toggles the flag and audits", async () => {
    const t = makeContext();
    await seed(t);
    await asAdmin(t).mutation(api.admin.platformSettings.updateWatchAlerts, {
      enabled: true,
    });
    const settings = await t.query(
      api.admin.platformSettings.getPlatformSettings,
      {}
    );
    expect(settings.watchAlertsEnabled).toBe(true);
    // Separate from the sale-open reminders switch.
    expect(settings.pushRemindersEnabled).toBe(false);
    expect(await audits(t, "watch-alerts")).toBe(1);
  });

  it("rejects non-admins", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      t
        .withIdentity({ subject: BUYER })
        .mutation(api.admin.platformSettings.updateWatchAlerts, {
          enabled: true,
        })
    ).rejects.toThrow();
  });
});

describe("updateMinPhotos / getMinPhotosPerLot", () => {
  it("defaults to 8, then follows the stored value", async () => {
    const t = makeContext();
    await seed(t);
    expect(await t.run((ctx) => getMinPhotosPerLot(ctx))).toBe(8);
    await asAdmin(t).mutation(api.admin.platformSettings.updateMinPhotos, {
      count: MAX_MIN_PHOTOS_PER_LOT,
    });
    expect(await t.run((ctx) => getMinPhotosPerLot(ctx))).toBe(
      MAX_MIN_PHOTOS_PER_LOT
    );
    expect(
      (await t.query(api.admin.platformSettings.getPlatformSettings, {}))
        .minPhotosPerLot
    ).toBe(MAX_MIN_PHOTOS_PER_LOT);
    expect(await audits(t, "min-photos")).toBe(1);
  });

  it("caps the maximum at the eight required shots (the wizard's slots)", () => {
    expect(MAX_MIN_PHOTOS_PER_LOT).toBe(REQUIRED_PHOTO_ANGLES.length);
  });

  it("falls back to the default when the stored value exceeds the maximum", async () => {
    const t = makeContext();
    await t.run((ctx) =>
      ctx.db.insert("settings", {
        key: "min_photos_per_lot",
        value: MAX_MIN_PHOTOS_PER_LOT + 1,
        updatedAt: 1,
      })
    );
    expect(await t.run((ctx) => getMinPhotosPerLot(ctx))).toBe(8);
  });

  it("rejects non-admins", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      t
        .withIdentity({ subject: BUYER })
        .mutation(api.admin.platformSettings.updateMinPhotos, { count: 5 })
    ).rejects.toThrow();
  });

  it.each([
    0,
    MAX_MIN_PHOTOS_PER_LOT + 1,
    2.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])("rejects %s", async (count) => {
    const t = makeContext();
    await seed(t);
    await expect(
      asAdmin(t).mutation(api.admin.platformSettings.updateMinPhotos, {
        count,
      })
    ).rejects.toThrow("Minimum photos per lot must be");
    expect(await audits(t, "min-photos")).toBe(0);
  });
});

describe("deposit bank details", () => {
  const details = {
    bank: "FNB",
    accountName: "AgriBid (Pty) Ltd",
    accountNumber: "62812345678",
    branchCode: "250655",
  };
  const rules = { enabled: true, amount: 5000, refundDays: 3 };

  it.each([
    { label: "no settings", entries: [] },
    { label: "partial details", entries: [["deposit_bank_name", "FNB"]] },
    {
      label: "whitespace",
      entries: [
        ["deposit_bank_name", "FNB"],
        ["deposit_account_name", "  \t  "],
        ["deposit_account_number", "62812345678"],
        ["deposit_branch_code", "250655"],
      ],
    },
    {
      label: "invalid account number",
      entries: [
        ["deposit_bank_name", "FNB"],
        ["deposit_account_name", "AgriBid"],
        ["deposit_account_number", "000"],
        ["deposit_branch_code", "250655"],
      ],
    },
  ] as const)("rejects activation with $label", async ({ entries }) => {
    const t = makeContext();
    await seed(t, false);
    await t.run(async (ctx) => {
      for (const [key, value] of entries) {
        await ctx.db.insert("settings", { key, value, updatedAt: 1 });
      }
    });
    await expect(
      asAdmin(t).mutation(
        api.admin.platformSettings.updateRegistrationDeposit,
        rules
      )
    ).rejects.toThrow("Save complete deposit bank details");
    expect(
      (await t.query(api.admin.platformSettings.getPlatformSettings)).deposit
        .enabled
    ).toBe(false);
    expect(await audits(t, "registration-deposit")).toBe(0);
  });

  it("accepts partial setup while off, enables with complete details and protects them while on", async () => {
    const t = makeContext();
    await seed(t, false);
    const admin = asAdmin(t);
    const {
      updateRegistrationDeposit,
      updateDepositBankDetails,
      getDepositBankDetails,
    } = api.admin.platformSettings;
    const partial = { ...details, branchCode: "" };
    await admin.mutation(updateDepositBankDetails, partial);
    await admin.mutation(updateDepositBankDetails, {
      ...details,
      bank: " FNB ",
      branchCode: " 250655 ",
    });
    await admin.mutation(updateRegistrationDeposit, rules);
    await admin.mutation(updateRegistrationDeposit, { ...rules, amount: 4500 });
    await admin.mutation(updateDepositBankDetails, {
      ...details,
      bank: "Standard Bank",
    });
    await expect(
      admin.mutation(updateDepositBankDetails, partial)
    ).rejects.toThrow(
      "Save all four bank details, or disable registration deposits to save them in stages."
    );
    expect(await admin.query(getDepositBankDetails)).toEqual({
      ...details,
      bank: "Standard Bank",
    });
    expect(await audits(t, "deposit-bank-details")).toBe(3);
    await admin.mutation(updateRegistrationDeposit, {
      ...rules,
      enabled: false,
    });
    await admin.mutation(updateDepositBankDetails, partial);
    expect((await admin.query(getDepositBankDetails)).branchCode).toBeNull();
    await t.finishAllScheduledFunctions(() => undefined);
  });

  it("allows a legacy enabled configuration to be disabled or repaired", async () => {
    const t = makeContext();
    await seed(t, true);
    const admin = asAdmin(t);
    const {
      getPlatformSettings,
      updateRegistrationDeposit,
      updateDepositBankDetails,
    } = api.admin.platformSettings;
    expect((await t.query(getPlatformSettings)).deposit.enabled).toBe(true);
    await expect(
      admin.mutation(updateRegistrationDeposit, rules)
    ).rejects.toThrow("Save complete deposit bank details");
    await expect(
      admin.mutation(updateDepositBankDetails, { ...details, bank: "" })
    ).rejects.toThrow("Save all four bank details");
    await admin.mutation(updateDepositBankDetails, details);
    await admin.mutation(updateRegistrationDeposit, rules);
    await admin.mutation(updateRegistrationDeposit, {
      ...rules,
      enabled: false,
    });
    await t.finishAllScheduledFunctions(() => undefined);
    expect((await t.query(getPlatformSettings)).deposit.enabled).toBe(false);
    await admin.mutation(updateDepositBankDetails, details);
    await admin.mutation(updateRegistrationDeposit, rules);
    expect((await t.query(getPlatformSettings)).deposit.enabled).toBe(true);
  });

  it("cannot enable and clear the details concurrently", async () => {
    const t = makeContext();
    await seed(t, false);
    const admin = asAdmin(t);
    const {
      getPlatformSettings,
      getDepositBankDetails,
      updateRegistrationDeposit,
      updateDepositBankDetails,
    } = api.admin.platformSettings;
    await admin.mutation(updateDepositBankDetails, details);

    const outcomes = await Promise.allSettled([
      admin.mutation(updateRegistrationDeposit, rules),
      admin.mutation(updateDepositBankDetails, { ...details, bank: " " }),
    ]);
    expect(
      outcomes.filter((outcome) => outcome.status === "fulfilled")
    ).toHaveLength(1);
    const settings = await t.query(getPlatformSettings);
    const bank = await admin.query(getDepositBankDetails);
    expect(bank.bank).toBe(settings.deposit.enabled ? details.bank : null);
  });

  it.each([
    "deposit_enabled",
    "deposit_bank_name",
    "deposit_account_name",
    "deposit_account_number",
    "deposit_branch_code",
  ])("keeps %s out of generic system writes", async (key) => {
    const t = makeContext();
    await seed(t);
    await expect(
      asAdmin(t).mutation(api.admin.settings.updateSystemConfig, {
        key,
        value: true,
      })
    ).rejects.toThrow("Invalid setting key");
  });

  it("lets an admin set them, audits it and shows them to signed-in users", async () => {
    const t = makeContext();
    await seed(t);
    await asAdmin(t).mutation(
      api.admin.platformSettings.updateDepositBankDetails,
      details
    );
    expect(await audits(t, "deposit-bank-details")).toBe(1);
    expect(
      await t
        .withIdentity({ subject: BUYER })
        .query(api.admin.platformSettings.getDepositBankDetails, {})
    ).toEqual({
      bank: "FNB",
      accountName: "AgriBid (Pty) Ltd",
      accountNumber: "62812345678",
      branchCode: "250655",
    });
  });

  it("returns nulls when unset", async () => {
    const t = makeContext();
    await seed(t);
    expect(
      await t
        .withIdentity({ subject: BUYER })
        .query(api.admin.platformSettings.getDepositBankDetails, {})
    ).toEqual({
      bank: null,
      accountName: null,
      accountNumber: null,
      branchCode: null,
    });
  });

  it("clears a value with an empty string", async () => {
    const t = makeContext();
    await seed(t, false);
    await asAdmin(t).mutation(
      api.admin.platformSettings.updateDepositBankDetails,
      details
    );
    await asAdmin(t).mutation(
      api.admin.platformSettings.updateDepositBankDetails,
      { bank: "", accountName: "", accountNumber: "", branchCode: "" }
    );
    const result = await t
      .withIdentity({ subject: BUYER })
      .query(api.admin.platformSettings.getDepositBankDetails, {});
    expect(result.bank).toBeNull();
    expect(result.accountNumber).toBeNull();
  });

  it("is hidden from signed-out visitors and the public settings", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      t.query(api.admin.platformSettings.getDepositBankDetails, {})
    ).rejects.toThrow("Not authenticated");
    const pub = await t.query(
      api.admin.platformSettings.getPlatformSettings,
      {}
    );
    expect(JSON.stringify(pub)).not.toContain("account");
  });

  it("only lets an admin write", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      t
        .withIdentity({ subject: BUYER })
        .mutation(api.admin.platformSettings.updateDepositBankDetails, details)
    ).rejects.toThrow("Admin privileges required");
    expect(await audits(t, "deposit-bank-details")).toBe(0);
  });

  it.each([
    ["a short account number", { accountNumber: "123" }, "6 to 16 digits"],
    [
      "a non-numeric account number",
      { accountNumber: "12ab5678" },
      "6 to 16 digits",
    ],
    ["a short branch code", { branchCode: "250" }, "6 digits"],
    ["an overlong bank name", { bank: "x".repeat(500) }, "at most"],
  ])("rejects %s", async (_label, override, message) => {
    const t = makeContext();
    await seed(t);
    await expect(
      asAdmin(t).mutation(api.admin.platformSettings.updateDepositBankDetails, {
        ...details,
        ...override,
      })
    ).rejects.toThrow(message);
  });
});

describe("proclaimed holidays", () => {
  const { addProclaimedHoliday, removeProclaimedHoliday } =
    api.admin.platformSettings;
  const list = (t: TestContext) =>
    asAdmin(t).query(api.admin.platformSettings.getProclaimedHolidays, {});

  it("is empty until an admin adds dates, kept sorted and audited", async () => {
    const t = makeContext();
    await seed(t);
    expect(await list(t)).toEqual([]);
    await asAdmin(t).mutation(addProclaimedHoliday, { date: "2027-05-04" });
    await asAdmin(t).mutation(addProclaimedHoliday, { date: "2026-11-04" });
    expect(await list(t)).toEqual(["2026-11-04", "2027-05-04"]);
    expect(await audits(t, "proclaimed-holidays")).toBe(2);
    const details = await t.run(async (ctx) =>
      (await ctx.db.query("auditLogs").collect()).map((row) => row.details)
    );
    expect(details[0]).toContain("Added proclaimed holiday 2027-05-04");
  });

  it("removes a date and audits it", async () => {
    const t = makeContext();
    await seed(t);
    await asAdmin(t).mutation(addProclaimedHoliday, { date: "2026-11-04" });
    await asAdmin(t).mutation(removeProclaimedHoliday, { date: "2026-11-04" });
    expect(await list(t)).toEqual([]);
    expect(await audits(t, "proclaimed-holidays")).toBe(2);
  });

  it("rejects a duplicate and removing a date that is not listed", async () => {
    const t = makeContext();
    await seed(t);
    await asAdmin(t).mutation(addProclaimedHoliday, { date: "2026-11-04" });
    await expect(
      asAdmin(t).mutation(addProclaimedHoliday, { date: "2026-11-04" })
    ).rejects.toThrow("already listed");
    await expect(
      asAdmin(t).mutation(removeProclaimedHoliday, { date: "2026-11-05" })
    ).rejects.toThrow("not listed");
    expect(await list(t)).toEqual(["2026-11-04"]);
    expect(await audits(t, "proclaimed-holidays")).toBe(1);
  });

  it.each(["", "2026-02-29", "4 November 2026", "2026-11-04,2026-11-05"])(
    "rejects %j",
    async (date) => {
      const t = makeContext();
      await seed(t);
      await expect(
        asAdmin(t).mutation(addProclaimedHoliday, { date })
      ).rejects.toThrow("YYYY-MM-DD");
      expect(await audits(t, "proclaimed-holidays")).toBe(0);
    }
  );

  it("caps the list", async () => {
    const t = makeContext();
    await seed(t);
    const full = Array.from({ length: MAX_PROCLAIMED_HOLIDAYS }, (_, index) =>
      new Date(Date.UTC(2027, 0, 1 + index)).toISOString().slice(0, 10)
    );
    await t.run(async (ctx) => {
      await ctx.db.insert("settings", {
        key: "proclaimed_holidays",
        value: full.join(","),
        updatedAt: 1,
      });
    });
    await expect(
      asAdmin(t).mutation(addProclaimedHoliday, { date: "2028-05-04" })
    ).rejects.toThrow(`At most ${String(MAX_PROCLAIMED_HOLIDAYS)}`);
    expect(await list(t)).toHaveLength(MAX_PROCLAIMED_HOLIDAYS);
  });

  it("ignores junk and duplicates in the stored value", async () => {
    const t = makeContext();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("settings", {
        key: "proclaimed_holidays",
        value: "2027-05-04,nope,2026-02-30,2026-11-04,2027-05-04",
        updatedAt: 1,
      });
    });
    expect(await list(t)).toEqual(["2026-11-04", "2027-05-04"]);
  });

  it("is admin only", async () => {
    const t = makeContext();
    await seed(t);
    const buyer = t.withIdentity({ subject: BUYER });
    for (const caller of [buyer, t]) {
      await expect(
        caller.query(api.admin.platformSettings.getProclaimedHolidays, {})
      ).rejects.toThrow();
      await expect(
        caller.mutation(addProclaimedHoliday, { date: "2026-11-04" })
      ).rejects.toThrow();
      await expect(
        caller.mutation(removeProclaimedHoliday, { date: "2026-11-04" })
      ).rejects.toThrow();
    }
    expect(await audits(t, "proclaimed-holidays")).toBe(0);
  });
});

describe("updateSellerSoldLots", () => {
  it("is on until an admin switches it off, and audits the change", async () => {
    const t = makeContext();
    await seed(t);
    const read = () =>
      t.query(api.admin.platformSettings.getPlatformSettings, {});
    expect((await read()).sellerPagesShowSoldLots).toBe(true);

    await asAdmin(t).mutation(api.admin.platformSettings.updateSellerSoldLots, {
      show: false,
    });
    expect((await read()).sellerPagesShowSoldLots).toBe(false);
    expect(await audits(t, "seller-page-sold-lots")).toBe(1);
  });

  it("rejects non-admins and signed-out callers", async () => {
    const t = makeContext();
    await seed(t);
    await expect(
      t
        .withIdentity({ subject: BUYER })
        .mutation(api.admin.platformSettings.updateSellerSoldLots, {
          show: false,
        })
    ).rejects.toThrow();
    await expect(
      t.mutation(api.admin.platformSettings.updateSellerSoldLots, {
        show: false,
      })
    ).rejects.toThrow();
    expect(
      (await t.query(api.admin.platformSettings.getPlatformSettings, {}))
        .sellerPagesShowSoldLots
    ).toBe(true);
  });
});
