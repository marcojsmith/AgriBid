import {
  DEFAULT_BUYER_PREMIUM_PCT,
  MS_PER_DAY,
  MS_PER_HOUR,
} from "../constants";
import type { MutationCtx } from "../_generated/server";
import { helpFaqs } from "../lib/helpFaqs";
import { ensureLegalPageDraftRows } from "../lib/legalPages";
import { MOCK_BUYER_PROFILES, MOCK_EXTRA_SELLER_PROFILES } from "./mockData";

/**
 * Seeds the inactive platform fee rows.
 *
 * @param ctx - Mutation context.
 * @param now - Timestamp the rows are dated from.
 */
export async function seedPlatformFees(
  ctx: MutationCtx,
  now: number
): Promise<void> {
  // 2.8. Seed Platform Fees (only when the table is empty)
  const existingFee = await ctx.db.query("platformFees").first();
  if (!existingFee) {
    // Inserted INACTIVE on purpose. Seeded lots carry an auction-sourced 5%
    // commission snapshot, which is the one seller commission; an active seller
    // % row would be ignored for them anyway (and charging both would double
    // charge). Keeping it inactive documents the rule and lets an admin switch
    // the platform to fee-row commissions deliberately.
    await ctx.db.insert("platformFees", {
      name: "Seller Commission",
      description: "Percentage fee charged to sellers on successful sales.",
      feeType: "percentage",
      // Percentage fee values are fractions (0.05 = 5%).
      value: 0.05,
      appliesTo: "seller",
      isActive: false,
      visibleToBuyer: true,
      visibleToSeller: true,
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    });
    // Inserted INACTIVE on purpose. Seeded lots carry an auction-sourced 12%
    // snapshot, which is the one buyer premium; an active buyer % row would be
    // ignored for them anyway. Keeping it inactive documents the rule (one
    // premium, never both) and lets an admin switch the platform to fee-row
    // premiums deliberately. The seeded lotFees ledger still references it.
    await ctx.db.insert("platformFees", {
      name: "Buyer's Premium",
      description:
        "Percentage premium added to the winning bid, paid by the buyer.",
      feeType: "percentage",
      value: DEFAULT_BUYER_PREMIUM_PCT / 100,
      appliesTo: "buyer",
      isActive: false,
      visibleToBuyer: true,
      visibleToSeller: true,
      sortOrder: 2,
      createdAt: now,
      updatedAt: now,
    });
  }
}

/**
 * Seeds the welcome notification.
 *
 * @param ctx - Mutation context.
 * @param now - Timestamp the rows are dated from.
 */
export async function seedWelcomeNotification(
  ctx: MutationCtx,
  now: number
): Promise<void> {
  // 3.11. Seed the welcome notification (only while the table is empty)
  const existingNotification = await ctx.db.query("notifications").first();
  if (!existingNotification) {
    await ctx.db.insert("notifications", {
      recipientId: "all",
      type: "info",
      title: "Welcome to the AgriBid showcase",
      message:
        "This deployment runs on demo data for demonstration purposes. Sales are re-timed weekly so one is always live.",
      isRead: false,
      createdAt: now - 2 * MS_PER_DAY,
    });
  }
}

/**
 * Seeds the per-user activity feeds.
 *
 * @param ctx - Mutation context.
 * @param now - Timestamp the rows are dated from.
 * @param sellerId - The mock seller's userId.
 */
export async function seedActivityFeeds(
  ctx: MutationCtx,
  now: number,
  sellerId: string
): Promise<void> {
  // 3.13. Seed the per-user activity feeds (only while the table is empty)
  const existingActivity = await ctx.db.query("userActivity").first();
  if (!existingActivity) {
    const mockUsers: { userId: string; createdDaysAgo: number }[] = [
      ...MOCK_BUYER_PROFILES.map((buyer) => ({
        userId: buyer.userId,
        createdDaysAgo: buyer.createdDaysAgo,
      })),
      ...MOCK_EXTRA_SELLER_PROFILES.map((seller) => ({
        userId: seller.userId,
        createdDaysAgo: seller.createdDaysAgo,
      })),
      { userId: sellerId, createdDaysAgo: 180 }, // Clerk-synced mock seller
    ];

    for (const user of mockUsers) {
      const createdAt = now - user.createdDaysAgo * MS_PER_DAY;
      await ctx.db.insert("userActivity", {
        userId: user.userId,
        type: "account_created",
        description: "Joined AgriBid",
        createdAt,
      });
      await ctx.db.insert("userActivity", {
        userId: user.userId,
        type: "verification_approved",
        description: "Verification approved",
        createdAt: createdAt + 2 * MS_PER_DAY,
      });
    }
  }
}

/**
 * Seeds one pending profile flag.
 *
 * @param ctx - Mutation context.
 * @param now - Timestamp the rows are dated from.
 */
export async function seedProfileFlag(
  ctx: MutationCtx,
  now: number
): Promise<void> {
  // 3.15. Seed one profile flag (only while the table is empty)
  const existingProfileFlag = await ctx.db.query("profileFlags").first();
  if (!existingProfileFlag) {
    await ctx.db.insert("profileFlags", {
      reportedUserId: "mock-seller-3",
      reporterId: "mock-buyer-5",
      reason: "fraudulent_listings",
      details:
        "Listed a telehandler with photos taken from another dealer's website.",
      status: "pending",
      createdAt: now - 8 * MS_PER_HOUR,
    });
  }
}

/**
 * Seeds the default FAQ items.
 *
 * @param ctx - Mutation context.
 */
export async function seedFaqItems(ctx: MutationCtx): Promise<void> {
  // 4. Seed Default FAQ Items
  const defaultFaqItems = helpFaqs;

  const existingFaq = await ctx.db.query("faqItems").first();
  if (!existingFaq) {
    await Promise.all(
      defaultFaqItems.map((item, index) =>
        ctx.db.insert("faqItems", {
          ...item,
          order: index,
          isPublished: true,
        })
      )
    );
    console.log(
      `Seeded ${defaultFaqItems.length.toString()} default FAQ items.`
    );
  }
}

/**
 * Seeds the unpublished legal page drafts.
 *
 * @param ctx - Mutation context.
 */
export async function seedLegalPages(ctx: MutationCtx): Promise<void> {
  // 4.5. Seed the legal page drafts. Idempotent: existing rows (body, title and
  // publish state) are never touched, and new rows are always unpublished, so
  // `weeklyReset` on production cannot overwrite or publish legal text.
  const createdLegalPages = await ensureLegalPageDraftRows(ctx);
  if (createdLegalPages.length > 0) {
    console.log(
      `Seeded unpublished legal page drafts: ${createdLegalPages.join(", ")}.`
    );
  }
}
