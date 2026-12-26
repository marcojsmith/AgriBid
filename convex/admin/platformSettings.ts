import { ConvexError, v } from "convex/values";

import { internal } from "../_generated/api";
import { mutation, query } from "../_generated/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { logAudit } from "../admin_utils";
import { requireAdmin, requireAuth } from "../lib/auth";
import * as constants from "../constants";
import { isCalendarDate } from "../lib/businessDays";
import {
  DEPOSIT_ACCOUNT_NUMBER_PATTERN,
  DEPOSIT_BRANCH_CODE_PATTERN,
  usableDepositBankDetails,
  type DepositBankDetails,
} from "../lib/depositBankDetails";
import { assertRatePrecision } from "../lib/ratePrecision";

/** `settings` table keys owned by this module. */
const KEYS = {
  buyerPremiumPct: "buyer_premium_pct",
  depositEnabled: "deposit_enabled",
  depositAmount: "deposit_amount",
  depositRefundDays: "deposit_refund_days",
  sellerCommissionPct: "seller_commission_pct",
  sellerPayoutDays: "seller_payout_days",
  financeContactName: "finance_contact_name",
  financeContactCompany: "finance_contact_company",
  financeContactPhone: "finance_contact_phone",
  pushRemindersEnabled: "push_reminders_enabled",
  watchAlertsEnabled: "watch_alerts_enabled",
  minPhotosPerLot: "min_photos_per_lot",
  lotApprovalBusinessDays: "lot_approval_business_days",
  proclaimedHolidays: "proclaimed_holidays",
  depositBankName: "deposit_bank_name",
  depositAccountName: "deposit_account_name",
  depositAccountNumber: "deposit_account_number",
  depositBranchCode: "deposit_branch_code",
  soldPriceVisibility: "sold_price_visibility",
  sellerPageSoldLots: "seller_page_sold_lots",
} as const;

const PHONE_PATTERN = /^[+\d][\d\s()-]{6,24}$/;

const SuccessValidator = v.object({ success: v.boolean() });

type SettingValue = string | number | boolean;

interface SettingWrite {
  key: string;
  value: SettingValue;
  description: string;
}

/**
 * Reads a raw setting value.
 *
 * @param ctx - Query context
 * @param key - Setting key
 * @returns The stored value or undefined
 */
async function readRaw(
  ctx: QueryCtx,
  key: string
): Promise<SettingValue | undefined> {
  const row = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  return row?.value;
}

/**
 * Reads a numeric setting, falling back to the default when the stored value
 * is missing, not a finite number, out of range or (optionally) not an integer.
 *
 * @param ctx - Query context
 * @param key - Setting key
 * @param fallback - Default value
 * @param min - Inclusive minimum
 * @param max - Inclusive maximum
 * @param integer - Whether the value must be an integer
 * @returns The effective value
 */
async function readNumber(
  ctx: QueryCtx,
  key: string,
  fallback: number,
  min: number,
  max: number,
  integer: boolean
): Promise<number> {
  const value = await readRaw(ctx, key);
  if (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max &&
    (!integer || Number.isInteger(value))
  ) {
    return value;
  }
  return fallback;
}

/**
 * Reads a boolean setting with a default.
 *
 * @param ctx - Query context
 * @param key - Setting key
 * @param fallback - Default value
 * @returns The effective value
 */
async function readBoolean(
  ctx: QueryCtx,
  key: string,
  fallback: boolean
): Promise<boolean> {
  const value = await readRaw(ctx, key);
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Whether the "Remind me" sale-open push reminders feature is switched on.
 *
 * @param ctx - Query or mutation context
 * @returns True when admins have enabled push reminders (default off)
 */
export async function isPushRemindersEnabled(ctx: QueryCtx): Promise<boolean> {
  return await readBoolean(
    ctx,
    KEYS.pushRemindersEnabled,
    constants.DEFAULT_PUSH_REMINDERS_ENABLED
  );
}

/**
 * Whether the watched-lot alerts (outbid, closing in 1 hour) are switched on.
 *
 * @param ctx - Query or mutation context
 * @returns True when admins have enabled watched-lot alerts (default off)
 */
export async function isWatchAlertsEnabled(ctx: QueryCtx): Promise<boolean> {
  return await readBoolean(
    ctx,
    KEYS.watchAlertsEnabled,
    constants.DEFAULT_WATCH_ALERTS_ENABLED
  );
}

/**
 * Whether public seller pages show sold lots and the sold count (ADR 0052).
 *
 * @param ctx - Query or mutation context
 * @returns False only when an admin has switched them off (default on)
 */
export async function areSellerSoldLotsShown(ctx: QueryCtx): Promise<boolean> {
  return await readBoolean(
    ctx,
    KEYS.sellerPageSoldLots,
    constants.DEFAULT_SELLER_PAGE_SOLD_LOTS
  );
}

/** Who may read the sold-price history (ADR 0049). */
export const soldPriceVisibilityValidator = v.union(
  v.literal("everyone"),
  v.literal("signed_in")
);

/**
 * Who may read the sold-price history. Anything but a stored "everyone" means
 * signed-in users only, so nothing is public until an admin says so.
 *
 * @param ctx - Query or mutation context
 * @returns "everyone" or "signed_in"
 */
export async function getSoldPriceVisibility(
  ctx: QueryCtx
): Promise<"everyone" | "signed_in"> {
  const value = await readRaw(ctx, KEYS.soldPriceVisibility);
  return value === "everyone" ? "everyone" : "signed_in";
}

/**
 * Reads an optional text setting; empty or non-string values read as null.
 *
 * @param ctx - Query context
 * @param key - Setting key
 * @returns The stored text or null
 */
async function readText(ctx: QueryCtx, key: string): Promise<string | null> {
  const value = await readRaw(ctx, key);
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Minimum number of photos a lot needs before it can be submitted.
 *
 * @param ctx - Query context
 * @returns The configured minimum (1 to `MAX_MIN_PHOTOS_PER_LOT`, i.e. 8), default 8
 */
export async function getMinPhotosPerLot(ctx: QueryCtx): Promise<number> {
  return await readNumber(
    ctx,
    KEYS.minPhotosPerLot,
    constants.DEFAULT_MIN_PHOTOS_PER_LOT,
    1,
    constants.MAX_MIN_PHOTOS_PER_LOT,
    true
  );
}

/**
 * Business days the Sell wizard promises for a lot's approval.
 *
 * @param ctx - Query context
 * @returns The configured days (1 to 30), default 2
 */
export async function getLotApprovalBusinessDays(
  ctx: QueryCtx
): Promise<number> {
  return await readNumber(
    ctx,
    KEYS.lotApprovalBusinessDays,
    constants.DEFAULT_LOT_APPROVAL_BUSINESS_DAYS,
    1,
    constants.MAX_LOT_APPROVAL_BUSINESS_DAYS,
    true
  );
}

/**
 * One-off proclaimed public holidays that review deadlines and new buyer pay-by
 * dates skip, stored as one comma-separated setting. Invalid and repeated entries are ignored.
 *
 * @param ctx - Query context
 * @returns Sorted `YYYY-MM-DD` SAST calendar dates
 */
export async function readProclaimedHolidays(ctx: QueryCtx): Promise<string[]> {
  const stored = await readText(ctx, KEYS.proclaimedHolidays);
  const dates = new Set(stored?.split(",").filter(isCalendarDate));
  return [...dates]
    .sort((a, b) => a.localeCompare(b))
    .slice(0, constants.MAX_PROCLAIMED_HOLIDAYS);
}

/**
 * Seller commission percent shown to sellers, and deducted from payouts on
 * lots with no sale snapshot or seller fee rows.
 *
 * @param ctx - Query context
 * @returns The configured percent (0-100), default 8
 */
export async function getSellerCommissionPct(ctx: QueryCtx): Promise<number> {
  return await readNumber(
    ctx,
    KEYS.sellerCommissionPct,
    constants.DEFAULT_SELLER_COMMISSION_PCT,
    0,
    100,
    false
  );
}

/**
 * Calendar days from the buyer's confirmed payment to the seller's payout.
 *
 * @param ctx - Query context
 * @returns The configured days (1-60), default 7
 */
export async function getSellerPayoutDays(ctx: QueryCtx): Promise<number> {
  return await readNumber(
    ctx,
    KEYS.sellerPayoutDays,
    constants.DEFAULT_SELLER_PAYOUT_DAYS,
    1,
    constants.MAX_SELLER_PAYOUT_DAYS,
    true
  );
}

/**
 * Buyer's premium as a percent (0-100).
 *
 * @param ctx - Query context
 * @returns The configured percent, default 12
 */
export async function getBuyerPremiumPct(ctx: QueryCtx): Promise<number> {
  return await readNumber(
    ctx,
    KEYS.buyerPremiumPct,
    constants.DEFAULT_BUYER_PREMIUM_PCT,
    0,
    100,
    false
  );
}

/**
 * Whether the registration deposit is required (one setting read).
 *
 * @param ctx - Query or mutation context
 * @returns True when a deposit is required (legacy default on)
 */
export async function isDepositEnabled(ctx: QueryCtx): Promise<boolean> {
  return await readBoolean(
    ctx,
    KEYS.depositEnabled,
    constants.DEFAULT_DEPOSIT_ENABLED
  );
}

/**
 * The registration deposit rules with defaults applied.
 *
 * @param ctx - Query or mutation context
 * @returns Whether a deposit is required, its amount and the refund window
 */
export async function getDepositSetting(
  ctx: QueryCtx
): Promise<{ enabled: boolean; amount: number; refundDays: number }> {
  const [enabled, amount, refundDays] = await Promise.all([
    readBoolean(ctx, KEYS.depositEnabled, constants.DEFAULT_DEPOSIT_ENABLED),
    readNumber(
      ctx,
      KEYS.depositAmount,
      constants.DEFAULT_DEPOSIT_AMOUNT,
      0,
      constants.MAX_DEPOSIT_AMOUNT,
      true
    ),
    readNumber(
      ctx,
      KEYS.depositRefundDays,
      constants.DEFAULT_DEPOSIT_REFUND_DAYS,
      1,
      constants.MAX_DEPOSIT_REFUND_DAYS,
      true
    ),
  ]);
  return { enabled, amount, refundDays };
}

/** Validator for the resolved platform settings object. */
const PlatformSettingsValidator = v.object({
  buyerPremiumPct: v.number(),
  deposit: v.object({
    enabled: v.boolean(),
    amount: v.number(),
    refundDays: v.number(),
  }),
  sellerCosts: v.object({
    commissionPct: v.number(),
    payoutDays: v.number(),
  }),
  financeContact: v.object({
    name: v.union(v.string(), v.null()),
    company: v.union(v.string(), v.null()),
    phone: v.union(v.string(), v.null()),
  }),
  pushRemindersEnabled: v.boolean(),
  watchAlertsEnabled: v.boolean(),
  sellerPagesShowSoldLots: v.boolean(),
  minPhotosPerLot: v.number(),
  approvalBusinessDays: v.number(),
});

/**
 * Public query: every platform setting resolved with its default.
 *
 * Intentionally unauthenticated; these values are shown to buyers and sellers.
 */
export const getPlatformSettings = query({
  args: {},
  returns: PlatformSettingsValidator,
  handler: async (ctx) => {
    const [
      buyerPremiumPct,
      depositEnabled,
      depositAmount,
      depositRefundDays,
      commissionPct,
      payoutDays,
      name,
      company,
      phone,
      pushRemindersEnabled,
      watchAlertsEnabled,
      minPhotosPerLot,
      approvalBusinessDays,
      sellerPagesShowSoldLots,
    ] = await Promise.all([
      getBuyerPremiumPct(ctx),
      readBoolean(ctx, KEYS.depositEnabled, constants.DEFAULT_DEPOSIT_ENABLED),
      readNumber(
        ctx,
        KEYS.depositAmount,
        constants.DEFAULT_DEPOSIT_AMOUNT,
        0,
        constants.MAX_DEPOSIT_AMOUNT,
        true
      ),
      readNumber(
        ctx,
        KEYS.depositRefundDays,
        constants.DEFAULT_DEPOSIT_REFUND_DAYS,
        1,
        constants.MAX_DEPOSIT_REFUND_DAYS,
        true
      ),
      getSellerCommissionPct(ctx),
      getSellerPayoutDays(ctx),
      readText(ctx, KEYS.financeContactName),
      readText(ctx, KEYS.financeContactCompany),
      readText(ctx, KEYS.financeContactPhone),
      readBoolean(
        ctx,
        KEYS.pushRemindersEnabled,
        constants.DEFAULT_PUSH_REMINDERS_ENABLED
      ),
      isWatchAlertsEnabled(ctx),
      getMinPhotosPerLot(ctx),
      getLotApprovalBusinessDays(ctx),
      areSellerSoldLotsShown(ctx),
    ]);

    return {
      buyerPremiumPct,
      deposit: {
        enabled: depositEnabled,
        amount: depositAmount,
        refundDays: depositRefundDays,
      },
      sellerCosts: { commissionPct, payoutDays },
      financeContact: { name, company, phone },
      pushRemindersEnabled,
      watchAlertsEnabled,
      sellerPagesShowSoldLots,
      minPhotosPerLot,
      approvalBusinessDays,
    };
  },
});

/**
 * Throws unless `value` is a finite number within range (and an integer when
 * required). Rejects NaN and Infinity.
 *
 * @param label - Human label for the error message
 * @param value - Candidate value
 * @param min - Inclusive minimum
 * @param max - Inclusive maximum
 * @param integer - Whether the value must be an integer
 */
function assertNumber(
  label: string,
  value: number,
  min: number,
  max: number,
  integer: boolean
): void {
  if (
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  ) {
    throw new Error(
      `${label} must be ${integer ? "a whole number" : "a number"} between ${String(min)} and ${String(max)}`
    );
  }
}

/**
 * Upserts settings and writes one audit entry.
 *
 * @param ctx - Mutation context
 * @param writes - Settings to store
 * @param targetId - Audit target id
 * @param details - Audit text; defaults to the stored key and value pairs
 */
async function saveSettings(
  ctx: MutationCtx,
  writes: SettingWrite[],
  targetId: string,
  details?: string
): Promise<void> {
  for (const write of writes) {
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", write.key))
      .unique();
    if (existing) {
      await ctx.db.patch("settings", existing._id, {
        value: write.value,
        description: write.description,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("settings", {
        key: write.key,
        value: write.value,
        description: write.description,
        updatedAt: Date.now(),
      });
    }
  }
  await logAudit(ctx, {
    action: "UPDATE_SETTING",
    targetId,
    targetType: "setting",
    details:
      details ??
      `Updated ${writes.map((w) => `${w.key}=${String(w.value)}`).join(", ")}`,
  });
}

/**
 * Admin-only: set the buyer's premium (percent, 0-100).
 */
export const updateBuyerPremium = mutation({
  args: { pct: v.number() },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    assertNumber("Buyer premium", args.pct, 0, 100, false);
    await saveSettings(
      ctx,
      [
        {
          key: KEYS.buyerPremiumPct,
          value: args.pct,
          description:
            "Default buyer's premium (percent, 0-100) for auctions without their own",
        },
      ],
      "buyer-premium"
    );
    return { success: true };
  },
});

/**
 * Admin-only: choose who may read the sold-price history. Read it back with
 * `soldPrices.getSoldPriceAccess`.
 */
export const updateSoldPriceVisibility = mutation({
  args: { visibility: soldPriceVisibilityValidator },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    await saveSettings(
      ctx,
      [
        {
          key: KEYS.soldPriceVisibility,
          value: args.visibility,
          description:
            "Who may read sold prices: everyone, or signed_in users only",
        },
      ],
      "sold-price-visibility"
    );
    return { success: true };
  },
});

/**
 * Admin-only: set the registration deposit rules.
 */
export const updateRegistrationDeposit = mutation({
  args: {
    enabled: v.boolean(),
    amount: v.number(),
    refundDays: v.number(),
  },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    assertNumber(
      "Deposit amount",
      args.amount,
      0,
      constants.MAX_DEPOSIT_AMOUNT,
      true
    );
    assertNumber(
      "Deposit refund days",
      args.refundDays,
      1,
      constants.MAX_DEPOSIT_REFUND_DAYS,
      true
    );
    if (
      args.enabled &&
      !usableDepositBankDetails(await readDepositBankDetails(ctx))
    ) {
      throw new ConvexError(
        "Save complete deposit bank details before enabling registration deposits."
      );
    }
    const depositWasOn = await isDepositEnabled(ctx);
    await saveSettings(
      ctx,
      [
        {
          key: KEYS.depositEnabled,
          value: args.enabled,
          description: "Whether a registration deposit is required",
        },
        {
          key: KEYS.depositAmount,
          value: args.amount,
          description: "Registration deposit in rand (0-1,000,000)",
        },
        {
          key: KEYS.depositRefundDays,
          value: args.refundDays,
          description: "Days to refund a registration deposit (1-30)",
        },
      ],
      "registration-deposit"
    );
    // Buyers who were only waiting on the deposit are cleared by this change.
    if (depositWasOn && !args.enabled) {
      await ctx.scheduler.runAfter(
        0,
        internal.migrations.stampRegistrationClearedAfterDepositOff,
        {}
      );
    }
    return { success: true };
  },
});

/**
 * Admin-only: set the seller commission and payout days.
 */
export const updateSellerCosts = mutation({
  args: {
    commissionPct: v.number(),
    payoutDays: v.number(),
  },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    assertNumber("Seller commission", args.commissionPct, 0, 100, false);
    assertRatePrecision("Seller commission", args.commissionPct, "percent");
    assertNumber(
      "Seller payout days",
      args.payoutDays,
      1,
      constants.MAX_SELLER_PAYOUT_DAYS,
      true
    );
    await saveSettings(
      ctx,
      [
        {
          key: KEYS.sellerCommissionPct,
          value: args.commissionPct,
          description: "Seller commission (percent)",
        },
        {
          key: KEYS.sellerPayoutDays,
          value: args.payoutDays,
          description: "Days until seller payout (1-60)",
        },
      ],
      "seller-costs"
    );
    return { success: true };
  },
});

/**
 * Trims a finance contact text field and enforces the length cap.
 *
 * @param label - Field label for errors
 * @param value - Raw input
 * @returns The trimmed value
 */
function cleanContactText(label: string, value: string): string {
  const trimmed = value.trim();
  if (trimmed.length > constants.MAX_FINANCE_CONTACT_FIELD_LENGTH) {
    throw new Error(
      `${label} must be at most ${String(constants.MAX_FINANCE_CONTACT_FIELD_LENGTH)} characters`
    );
  }
  return trimmed;
}

/**
 * Admin-only: set the finance contact shown to buyers. An empty value clears it.
 */
export const updateFinanceContact = mutation({
  args: { name: v.string(), company: v.string(), phone: v.string() },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const name = cleanContactText("Finance contact name", args.name);
    const company = cleanContactText("Finance contact company", args.company);
    const phone = cleanContactText("Finance contact phone", args.phone);
    if (phone !== "" && !PHONE_PATTERN.test(phone)) {
      throw new Error("Finance contact phone is not a valid phone number");
    }
    await saveSettings(
      ctx,
      [
        {
          key: KEYS.financeContactName,
          value: name,
          description: "Finance contact name (empty clears)",
        },
        {
          key: KEYS.financeContactCompany,
          value: company,
          description: "Finance contact company (empty clears)",
        },
        {
          key: KEYS.financeContactPhone,
          value: phone,
          description: "Finance contact phone (empty clears)",
        },
      ],
      "finance-contact"
    );
    return { success: true };
  },
});

/** Validator for the bank account buyers pay their deposit into. */
const DepositBankDetailsValidator = v.object({
  bank: v.union(v.string(), v.null()),
  accountName: v.union(v.string(), v.null()),
  accountNumber: v.union(v.string(), v.null()),
  branchCode: v.union(v.string(), v.null()),
});

/**
 * Reads the four stored EFT settings in the caller's transaction.
 *
 * @param ctx - Query or mutation context
 * @returns The bank details, including any unset fields
 */
async function readDepositBankDetails(
  ctx: QueryCtx
): Promise<DepositBankDetails> {
  const [bank, accountName, accountNumber, branchCode] = await Promise.all([
    readText(ctx, KEYS.depositBankName),
    readText(ctx, KEYS.depositAccountName),
    readText(ctx, KEYS.depositAccountNumber),
    readText(ctx, KEYS.depositBranchCode),
  ]);
  return { bank, accountName, accountNumber, branchCode };
}

/**
 * Signed-in users only: the bank account to pay the registration deposit into.
 * Deliberately not part of the public `getPlatformSettings`.
 */
export const getDepositBankDetails = query({
  args: {},
  returns: DepositBankDetailsValidator,
  handler: async (ctx) => {
    await requireAuth(ctx);
    return await readDepositBankDetails(ctx);
  },
});

/**
 * Admin-only: set the deposit bank details. Fields can be cleared while deposits are off.
 */
export const updateDepositBankDetails = mutation({
  args: {
    bank: v.string(),
    accountName: v.string(),
    accountNumber: v.string(),
    branchCode: v.string(),
  },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const bank = cleanContactText("Bank name", args.bank);
    const accountName = cleanContactText("Account name", args.accountName);
    const accountNumber = args.accountNumber.trim();
    const branchCode = args.branchCode.trim();
    if (
      accountNumber !== "" &&
      !DEPOSIT_ACCOUNT_NUMBER_PATTERN.test(accountNumber)
    ) {
      throw new ConvexError("Account number must be 6 to 16 digits");
    }
    if (branchCode !== "" && !DEPOSIT_BRANCH_CODE_PATTERN.test(branchCode)) {
      throw new ConvexError("Branch code must be 6 digits");
    }
    if (
      !usableDepositBankDetails({
        bank,
        accountName,
        accountNumber,
        branchCode,
      }) &&
      (await isDepositEnabled(ctx))
    ) {
      throw new ConvexError(
        "Save all four bank details, or disable registration deposits to save them in stages."
      );
    }
    await saveSettings(
      ctx,
      [
        {
          key: KEYS.depositBankName,
          value: bank,
          description: "Deposit bank name (empty clears)",
        },
        {
          key: KEYS.depositAccountName,
          value: accountName,
          description: "Deposit account holder name (empty clears)",
        },
        {
          key: KEYS.depositAccountNumber,
          value: accountNumber,
          description: "Deposit account number (empty clears)",
        },
        {
          key: KEYS.depositBranchCode,
          value: branchCode,
          description: "Deposit branch code (empty clears)",
        },
      ],
      "deposit-bank-details"
    );
    return { success: true };
  },
});

/**
 * Admin-only: switch sale-open push reminders on or off.
 */
export const updatePushReminders = mutation({
  args: { enabled: v.boolean() },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    await saveSettings(
      ctx,
      [
        {
          key: KEYS.pushRemindersEnabled,
          value: args.enabled,
          description: "Whether push reminders are enabled",
        },
      ],
      "push-reminders"
    );
    return { success: true };
  },
});

/**
 * Admin-only: switch watched-lot alerts (outbid, closing in 1 hour) on or off.
 */
export const updateWatchAlerts = mutation({
  args: { enabled: v.boolean() },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    await saveSettings(
      ctx,
      [
        {
          key: KEYS.watchAlertsEnabled,
          value: args.enabled,
          description: "Whether watched-lot alerts are enabled",
        },
      ],
      "watch-alerts"
    );
    return { success: true };
  },
});

/**
 * Admin-only: show or hide sold lots on every public seller page. Lot and sale
 * pages keep showing sold results.
 */
export const updateSellerSoldLots = mutation({
  args: { show: v.boolean() },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    await saveSettings(
      ctx,
      [
        {
          key: KEYS.sellerPageSoldLots,
          value: args.show,
          description: "Whether seller pages show sold lots",
        },
      ],
      "seller-page-sold-lots"
    );
    return { success: true };
  },
});

/**
 * Admin-only: set the minimum number of photos per lot (1-8: at most the
 * eight required shots, the wizard's photo slots).
 */
export const updateMinPhotos = mutation({
  args: { count: v.number() },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    assertNumber(
      "Minimum photos per lot",
      args.count,
      1,
      constants.MAX_MIN_PHOTOS_PER_LOT,
      true
    );
    await saveSettings(
      ctx,
      [
        {
          key: KEYS.minPhotosPerLot,
          value: args.count,
          description: "Minimum photos required per lot (1-8)",
        },
      ],
      "min-photos"
    );
    return { success: true };
  },
});

/**
 * Admin-only: set how many business days the Sell wizard promises for lot
 * approval (1-30).
 */
export const updateLotApprovalDays = mutation({
  args: { days: v.number() },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    assertNumber(
      "Approval business days",
      args.days,
      1,
      constants.MAX_LOT_APPROVAL_BUSINESS_DAYS,
      true
    );
    await saveSettings(
      ctx,
      [
        {
          key: KEYS.lotApprovalBusinessDays,
          value: args.days,
          description: "Business days to approve a lot (1-30)",
        },
      ],
      "lot-approval-days"
    );
    return { success: true };
  },
});

/**
 * Stores the proclaimed holiday list and audits the single change.
 *
 * @param ctx - Mutation context
 * @param dates - The new list
 * @param details - Audit text
 */
async function saveProclaimedHolidays(
  ctx: MutationCtx,
  dates: string[],
  details: string
): Promise<void> {
  await saveSettings(
    ctx,
    [
      {
        key: KEYS.proclaimedHolidays,
        value: dates.sort((a, b) => a.localeCompare(b)).join(","),
        description:
          "One-off public holidays (YYYY-MM-DD, SAST) that review deadlines and buyer pay-by dates skip",
      },
    ],
    "proclaimed-holidays",
    details
  );
}

/** Admin-only: the listed one-off proclaimed public holidays. */
export const getProclaimedHolidays = query({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await readProclaimedHolidays(ctx);
  },
});

/** Admin-only: add one proclaimed public holiday (SAST calendar date). */
export const addProclaimedHoliday = mutation({
  args: { date: v.string() },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    if (!isCalendarDate(args.date)) {
      throw new ConvexError(
        "Holiday date must be a real date as YYYY-MM-DD, from 2000 to 2099"
      );
    }
    const dates = await readProclaimedHolidays(ctx);
    if (dates.includes(args.date)) {
      throw new ConvexError(`${args.date} is already listed`);
    }
    if (dates.length >= constants.MAX_PROCLAIMED_HOLIDAYS) {
      throw new ConvexError(
        `At most ${String(constants.MAX_PROCLAIMED_HOLIDAYS)} holidays can be listed; remove a past one first`
      );
    }
    await saveProclaimedHolidays(
      ctx,
      [...dates, args.date],
      `Added proclaimed holiday ${args.date}`
    );
    return { success: true };
  },
});

/** Admin-only: remove one proclaimed public holiday. */
export const removeProclaimedHoliday = mutation({
  args: { date: v.string() },
  returns: SuccessValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const dates = await readProclaimedHolidays(ctx);
    if (!dates.includes(args.date)) {
      throw new ConvexError("That date is not listed");
    }
    await saveProclaimedHolidays(
      ctx,
      dates.filter((date) => date !== args.date),
      `Removed proclaimed holiday ${args.date}`
    );
    return { success: true };
  },
});
