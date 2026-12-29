import { MS_PER_DAY } from "../constants";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { updateCounter } from "../admin_utils";
import {
  MOCK_BUYER_PROFILES,
  MOCK_EXTRA_SELLER_PROFILES,
  MOCK_PRIMARY_SELLER_VAT,
  MOCK_SELLER_EMAIL,
  MOCK_SELLER_FALLBACK_USER_ID,
  MOCK_SELLER_RESPONSE_TIMES,
} from "./mockData";

/**
 * Ensures the synthetic showcase seller exists.
 *
 * The seller is found by its `mock-*` userId, never by e-mail: anyone can
 * register an e-mail address, and seeding must not pick or change a real
 * account. The synthetic profile cannot sign in.
 *
 * A new profile is added to the dashboard counters, for `weeklyReset`, which
 * does not recalculate them. A run that does recalculate writes absolute
 * values afterwards, so nothing is counted twice.
 *
 * @param ctx - Mutation context.
 * @returns The synthetic seller's profile.
 */
async function ensureMockSellerProfile(
  ctx: MutationCtx
): Promise<Doc<"profiles">> {
  const find = () =>
    ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) =>
        q.eq("userId", MOCK_SELLER_FALLBACK_USER_ID)
      )
      .unique();
  const existing = await find();
  if (existing) return existing;

  const now = Date.now();
  await ctx.db.insert("profiles", {
    userId: MOCK_SELLER_FALLBACK_USER_ID,
    name: "Mock Seller",
    email: MOCK_SELLER_EMAIL,
    role: "seller",
    isVerified: true,
    kycStatus: "verified",
    createdAt: now,
    updatedAt: now,
  });
  await updateCounter(ctx, "profiles", "total", 1);
  await updateCounter(ctx, "profiles", "verified", 1);
  const created = await find();
  if (!created) throw new Error("Could not create the mock seller profile");
  return created;
}

/**
 * Ensures the synthetic showcase users exist. It never changes the role or
 * verification of a real account.
 *
 * @param ctx - Mutation context.
 * @param now - Timestamp for `updatedAt`.
 * @returns The mock seller's userId.
 */
export async function seedMockUsers(
  ctx: MutationCtx,
  now: number
): Promise<string> {
  // 2. The synthetic showcase seller
  const sellerProfile = await ensureMockSellerProfile(ctx);
  const sellerId = sellerProfile.userId;

  // The mock seller is a VAT-registered farming business. Applied only while
  // the profile has no seller type, so a value set by an admin is never
  // overwritten.
  if (
    sellerProfile.sellerType === undefined ||
    sellerProfile.vatRegistered === undefined
  ) {
    await ctx.db.patch("profiles", sellerProfile._id, {
      ...(sellerProfile.sellerType === undefined && {
        sellerType: MOCK_PRIMARY_SELLER_VAT.sellerType,
      }),
      ...(sellerProfile.vatRegistered === undefined && {
        vatRegistered: MOCK_PRIMARY_SELLER_VAT.vatRegistered,
      }),
      updatedAt: now,
    });
  }

  // 2.75. Insert Synthetic Mock Users (display-only, bypassing Clerk sign-in)
  for (const buyer of MOCK_BUYER_PROFILES) {
    const existing = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", buyer.userId))
      .unique();
    if (existing) continue;

    await ctx.db.insert("profiles", {
      userId: buyer.userId,
      name: buyer.name,
      email: buyer.email,
      role: "buyer",
      isVerified: true,
      kycStatus: "verified",
      createdAt: now - buyer.createdDaysAgo * MS_PER_DAY,
      updatedAt: now,
    });
  }

  for (const seller of MOCK_EXTRA_SELLER_PROFILES) {
    const existing = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", seller.userId))
      .unique();
    if (existing) {
      // Synthetic profile from an earlier seed: backfill the VAT fields only.
      if (
        existing.sellerType === undefined ||
        existing.vatRegistered === undefined
      ) {
        await ctx.db.patch("profiles", existing._id, {
          ...(existing.sellerType === undefined && {
            sellerType: seller.sellerType,
          }),
          ...(existing.vatRegistered === undefined && {
            vatRegistered: seller.vatRegistered,
          }),
        });
      }
      continue;
    }

    await ctx.db.insert("profiles", {
      userId: seller.userId,
      name: seller.name,
      email: seller.email,
      role: "seller",
      isVerified: true,
      kycStatus: "verified",
      location: seller.location,
      bio: seller.bio,
      sellerType: seller.sellerType,
      vatRegistered: seller.vatRegistered,
      createdAt: now - seller.createdDaysAgo * MS_PER_DAY,
      updatedAt: now,
    });
  }

  return sellerId;
}

/**
 * Sets the response time of each seeded seller.
 *
 * @param ctx - Mutation context.
 * @param sellerId - The mock seller's userId.
 */
export async function seedSellerResponseTimes(
  ctx: MutationCtx,
  sellerId: string
): Promise<void> {
  // 3.2b. Admin-set seller response times (cycled so every variant shows)
  const responseTimeSellerIds = [
    sellerId,
    ...MOCK_EXTRA_SELLER_PROFILES.map((seller) => seller.userId),
  ];
  for (const [index, userId] of responseTimeSellerIds.entries()) {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .unique();
    if (!profile) continue;
    await ctx.db.patch("profiles", profile._id, {
      sellerResponseTime:
        MOCK_SELLER_RESPONSE_TIMES[index % MOCK_SELLER_RESPONSE_TIMES.length],
    });
  }
}
