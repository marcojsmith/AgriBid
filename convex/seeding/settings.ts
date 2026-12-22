import {
  DEFAULT_BUYER_PREMIUM_PCT,
  DEFAULT_DEPOSIT_AMOUNT,
  DEFAULT_DEPOSIT_ENABLED,
  DEFAULT_DEPOSIT_REFUND_DAYS,
  DEFAULT_MIN_PHOTOS_PER_LOT,
  DEFAULT_SELLER_COMMISSION_PCT,
  DEFAULT_SELLER_PAYOUT_DAYS,
} from "../constants";
import type { MutationCtx } from "../_generated/server";

/**
 * Inserts the default VAT rate when none has been set.
 *
 * Deliberately seeds nothing under `business.*`: those keys feed the public
 * footer and SEO data, and `weeklyReset` also runs against production, so a
 * seed must never invent a registration, VAT, phone or address. Admins enter
 * real company details on `/admin/business-info`.
 *
 * Never overwrites an existing value.
 *
 * @param ctx - Mutation context.
 * @param now - Timestamp for `updatedAt`.
 */
export async function seedPublicSettings(
  ctx: MutationCtx,
  now: number
): Promise<void> {
  const existing = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", "vat_rate_pct"))
    .unique();
  if (!existing) {
    await ctx.db.insert("settings", {
      key: "vat_rate_pct",
      value: 15,
      description: "VAT rate (percent) shown in buyer fee estimates (0-100)",
      updatedAt: now,
    });
  }
}

/**
 * Inserts one setting row when its key is absent. Never overwrites.
 *
 * @param ctx - Mutation context.
 * @param now - Timestamp for `updatedAt`.
 * @param key - Setting key.
 * @param value - Value to store when absent.
 * @param description - Row description.
 */
async function insertSettingIfAbsent(
  ctx: MutationCtx,
  now: number,
  key: string,
  value: string | number | boolean,
  description: string
): Promise<void> {
  const existing = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  if (!existing) {
    await ctx.db.insert("settings", {
      key,
      value,
      description,
      updatedAt: now,
    });
  }
}

/**
 * Seeds the platform settings owned by `convex/admin/platformSettings.ts`
 * (buyer premium, registration deposit, seller costs, minimum photos) with
 * their built-in defaults, so the admin screen shows real rows. These equal
 * the values the app already falls back to, so seeding them changes no
 * behaviour. Insert-if-absent only: admin-set values are never overwritten.
 *
 * @param ctx - Mutation context.
 * @param now - Timestamp for `updatedAt`.
 */
export async function seedPlatformSettingDefaults(
  ctx: MutationCtx,
  now: number
): Promise<void> {
  const rows: [string, string | number | boolean, string][] = [
    [
      "buyer_premium_pct",
      DEFAULT_BUYER_PREMIUM_PCT,
      "Default buyer's premium (percent, 0-100) for auctions without their own",
    ],
    [
      "deposit_enabled",
      DEFAULT_DEPOSIT_ENABLED,
      "Whether a registration deposit is required",
    ],
    [
      "deposit_amount",
      DEFAULT_DEPOSIT_AMOUNT,
      "Registration deposit in rand (0-1,000,000)",
    ],
    [
      "deposit_refund_days",
      DEFAULT_DEPOSIT_REFUND_DAYS,
      "Days to refund a registration deposit (1-30)",
    ],
    [
      "seller_commission_pct",
      DEFAULT_SELLER_COMMISSION_PCT,
      "Seller commission (percent)",
    ],
    [
      "seller_payout_days",
      DEFAULT_SELLER_PAYOUT_DAYS,
      "Days until seller payout (1-60)",
    ],
    [
      "min_photos_per_lot",
      DEFAULT_MIN_PHOTOS_PER_LOT,
      "Minimum photos required per lot (1-30)",
    ],
  ];
  for (const [key, value, description] of rows) {
    await insertSettingIfAbsent(ctx, now, key, value, description);
  }
}

/**
 * DEMO finance contact (name, company, phone). These are invented showcase
 * values copied from the design mockups; they are NOT real company details and
 * every row is labelled "DEMO" in its description so an admin can spot and
 * replace it on the admin settings screen.
 */
const DEMO_FINANCE_CONTACT: [string, string][] = [
  ["finance_contact_name", "Lee-Anne Vermeulen"],
  ["finance_contact_company", "com-fin"],
  ["finance_contact_phone", "083 277 0178"],
];

/**
 * Seeds the DEMO finance contact, insert-if-absent. Only the demo seed
 * (`runSeed`) calls this. `weeklyReset` runs against the production showcase
 * and must never invent company or contact details, so it skips it.
 *
 * @param ctx - Mutation context.
 * @param now - Timestamp for `updatedAt`.
 */
export async function seedDemoFinanceContact(
  ctx: MutationCtx,
  now: number
): Promise<void> {
  for (const [key, value] of DEMO_FINANCE_CONTACT) {
    await insertSettingIfAbsent(
      ctx,
      now,
      key,
      value,
      "DEMO value for the showcase, not a real contact. Replace in admin settings."
    );
  }
}
