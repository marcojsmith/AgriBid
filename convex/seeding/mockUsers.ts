import { MS_PER_DAY } from "../constants";
import type { MutationCtx } from "../_generated/server";
import {
  MOCK_ADMIN_EMAIL,
  MOCK_BUYER_PROFILES,
  MOCK_EXTRA_SELLER_PROFILES,
  MOCK_PRIMARY_SELLER_VAT,
  MOCK_SELLER_EMAIL,
  MOCK_SELLER_FALLBACK_USER_ID,
  MOCK_SELLER_RESPONSE_TIMES,
} from "./mockData";

/**
 * Ensures a profile exists for the mock seller email so `performSeed`'s
 * Clerk-dependent lookup can resolve it.
 *
 * `runSeed` still requires the profile to have been created by a real Clerk
 * sign-in (see the pr254 review fix), but the weekly cron reset deletes all
 * non-admin profiles — including the mock seller's. This recreates a
 * synthetic, display-only stand-in so consecutive resets keep working.
 *
 * @param ctx - Mutation context.
 */
export async function ensureMockSellerProfile(ctx: MutationCtx): Promise<void> {
  const existing = await ctx.db
    .query("profiles")
    .filter((q) => q.eq(q.field("email"), MOCK_SELLER_EMAIL))
    .first();
  if (existing) return;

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
}

/**
 * Resolves the mock seller and admin profiles and inserts the synthetic users.
 *
 * @param ctx - Mutation context.
 * @param now - Timestamp for `updatedAt`.
 * @returns The mock seller's userId.
 * @throws Error if the mock seller profile does not exist.
 */
export async function seedMockUsers(
  ctx: MutationCtx,
  now: number
): Promise<string> {
  // 2. Resolve the Mock Seller Profile (Clerk-dependent)
  // Note: with Clerk, a profile only exists once its owner has signed in at
  // least once (syncUser creates it on first login) — this seed step only
  // promotes an already-synced profile matching the mock email, it cannot
  // provision a brand-new Clerk identity. The weekly cron reset recreates a
  // synthetic stand-in (see ensureMockSellerProfile) so this lookup keeps
  // succeeding there.
  const sellerProfile = await ctx.db
    .query("profiles")
    .filter((q) => q.eq(q.field("email"), MOCK_SELLER_EMAIL))
    .first();

  if (!sellerProfile) {
    throw new Error(
      `Mock seller profile not found. Sign in as ${MOCK_SELLER_EMAIL} via Clerk first, then re-run the seed.`
    );
  }

  const sellerId: string = sellerProfile.userId;

  if (sellerProfile.role !== "seller") {
    await ctx.db.patch("profiles", sellerProfile._id, {
      role: "seller",
      isVerified: true,
      updatedAt: now,
    });
  }

  // The mock seller is a VAT-registered farming business. Applied only while
  // the profile has no seller type, so a value set by the seller or an admin
  // is never overwritten.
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

  // 2.5. Promote Mock Admin User Profile (Idempotent)
  const adminProfile = await ctx.db
    .query("profiles")
    .filter((q) => q.eq(q.field("email"), MOCK_ADMIN_EMAIL))
    .first();

  if (adminProfile && adminProfile.role !== "admin") {
    await ctx.db.patch("profiles", adminProfile._id, {
      role: "admin",
      isVerified: true,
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
