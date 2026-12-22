import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation, query } from "./_generated/server";
import {
  ensureFaqMetadata,
  helpFaqs,
  inferFaqTopic,
  legacyFaqSlug,
} from "./lib/helpFaqs";
import { faqTopicValidator } from "./lib/helpTopics";

/** FAQ fields shared with the existing admin editor. */
export const faqItemValidator = v.object({
  _id: v.id("faqItems"),
  _creationTime: v.number(),
  question: v.string(),
  answer: v.string(),
  order: v.number(),
  isPublished: v.boolean(),
  topic: v.optional(faqTopicValidator),
  slug: v.optional(v.string()),
});

/** Return published FAQ items in ascending order. */
export const getPublishedFaqs = query({
  args: {},
  returns: v.array(faqItemValidator),
  handler: async (ctx) => {
    const items = await ctx.db
      .query("faqItems")
      .withIndex("by_published_order", (q) => q.eq("isPublished", true))
      .take(200);
    return items.map((item) => ({
      ...item,
      slug: item.slug ?? legacyFaqSlug(item),
      topic: item.topic ?? inferFaqTopic(item.question),
    }));
  },
});

const migrationKey = "help_faq_migration_v2";
const obsoleteSeeds = new Map([
  [
    "How do I register to bid on AgriBid?",
    "Create a free account, then complete KYC",
  ],
  [
    "How does the bidding process work?",
    "Each lot lists a starting price and minimum bid increment.",
  ],
  [
    "What is a reserve price?",
    "A reserve price is the minimum amount the seller is willing to accept.",
  ],
  [
    "How do I list equipment for auction?",
    "Navigate to the Sell page, complete the listing form",
  ],
  [
    "What payment methods are accepted?",
    "Payment terms are agreed directly between buyer and seller",
  ],
  [
    "How long does KYC verification take?",
    "KYC verification is typically completed within one business day.",
  ],
]);

/** Adopt or install the approved answers and retire superseded seed copy. */
export const migrateHelpFaqs = internalMutation({
  args: { cursor: v.optional(v.string()), nextOrder: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { cursor, nextOrder }) => {
    const marker = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", migrationKey))
      .unique();
    if (marker?.value === true || (marker && marker.value !== cursor))
      return null;
    const page = await ctx.db
      .query("faqItems")
      .paginate({ cursor: cursor ?? null, numItems: 50 });
    let order = nextOrder ?? helpFaqs.length;
    for (const item of page.page) {
      const approved = helpFaqs.find(
        (answer) =>
          item.slug === answer.slug ||
          (!item.slug && item.question === answer.question)
      );
      const canonical = approved
        ? await ctx.db
            .query("faqItems")
            .withIndex("by_slug", (q) => q.eq("slug", approved.slug))
            .first()
        : null;
      if (approved && (!canonical || canonical._id === item._id)) {
        await ctx.db.patch("faqItems", item._id, {
          topic: approved.topic,
          slug: approved.slug,
          order: helpFaqs.indexOf(approved),
        });
      } else {
        const seed = obsoleteSeeds.get(item.question);
        await ctx.db.patch("faqItems", item._id, {
          ...(await ensureFaqMetadata(ctx, item)),
          order: order++,
          ...(seed && item.answer.startsWith(seed)
            ? { isPublished: false }
            : {}),
        });
      }
    }
    const value = page.isDone ? true : page.continueCursor;
    if (marker)
      await ctx.db.patch("settings", marker._id, {
        value,
        updatedAt: Date.now(),
      });
    else
      await ctx.db.insert("settings", {
        key: migrationKey,
        value,
        updatedAt: Date.now(),
      });
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.faq.migrateHelpFaqs, {
        cursor: page.continueCursor,
        nextOrder: order,
      });
      return null;
    }
    for (const [approvedOrder, item] of helpFaqs.entries()) {
      const existing = await ctx.db
        .query("faqItems")
        .withIndex("by_slug", (q) => q.eq("slug", item.slug))
        .first();
      if (!existing)
        await ctx.db.insert("faqItems", {
          ...item,
          order: approvedOrder,
          isPublished: true,
        });
    }
    return null;
  },
});

const buyerAnswersKey = "buyer_faq_answers_v1";
/** The answers this migration adds to a deployment seeded before them. */
const buyerAnswerSlugs = ["how-to-bid", "cancel-bid", "viewing"];
const oldClosingAnswer =
  "A bid in the last 2 minutes extends that lot’s closing time by 2 minutes.";
const oldBiddingQuestion = "How does the bidding process work?";
/** Every wording the seed has used for the retired bidding answer. */
const oldBiddingAnswers = [
  "Each auction lists a starting price and minimum bid increment. Place your bid before the countdown timer reaches zero. The highest bid when the timer expires wins — if the reserve price has been met.",
  "Each lot lists a starting price and minimum bid increment. Place your bid before the auction's countdown timer reaches zero. The highest bid when the timer expires wins — if the reserve price has been met.",
];

/**
 * Install the first-time-buyer answers once, correct the closing answer and
 * unpublish the old bidding answer. A row whose text an admin has changed is
 * left as it is. Reads at most 200 rows, the number Help shows.
 *
 * @returns How many rows were installed, corrected and unpublished
 */
export const installBuyerAnswers = internalMutation({
  args: {},
  returns: v.object({
    installed: v.number(),
    corrected: v.number(),
    retired: v.number(),
  }),
  handler: async (ctx) => {
    const result = { installed: 0, corrected: 0, retired: 0 };
    const marker = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", buyerAnswersKey))
      .unique();
    if (marker) return result;

    const rows = await ctx.db.query("faqItems").withIndex("by_order").take(200);
    for (const item of rows) {
      if (item.slug === "closing" && item.answer === oldClosingAnswer) {
        const closing = helpFaqs.find(({ slug }) => slug === "closing");
        if (!closing) continue;
        await ctx.db.patch("faqItems", item._id, { answer: closing.answer });
        result.corrected++;
      } else if (
        item.isPublished &&
        item.question === oldBiddingQuestion &&
        oldBiddingAnswers.includes(item.answer)
      ) {
        await ctx.db.patch("faqItems", item._id, { isPublished: false });
        result.retired++;
      }
    }

    const last = await ctx.db
      .query("faqItems")
      .withIndex("by_order")
      .order("desc")
      .first();
    let order = (last?.order ?? -1) + 1;
    for (const answer of helpFaqs) {
      if (!buyerAnswerSlugs.includes(answer.slug)) continue;
      const existing = await ctx.db
        .query("faqItems")
        .withIndex("by_slug", (q) => q.eq("slug", answer.slug))
        .first();
      if (existing) continue;
      await ctx.db.insert("faqItems", {
        ...answer,
        order: order++,
        isPublished: true,
      });
      result.installed++;
    }

    await ctx.db.insert("settings", {
      key: buyerAnswersKey,
      value: true,
      updatedAt: Date.now(),
    });
    return result;
  },
});

const depositAnswerKey = "deposit_faq_answer_v1";
/** The seeded wording that implied the refund is automatic. */
const oldDepositAnswer =
  "When a deposit is required, pay it by EFT. It counts towards your first won lot. If you don’t buy, the refund goes back to the account you paid from.";

/**
 * Once, replace the seeded deposit answer, which implied an automatic refund,
 * with the current wording. A row whose text an admin has changed is left as
 * it is.
 *
 * @returns How many rows were corrected
 */
export const correctDepositAnswer = internalMutation({
  args: {},
  returns: v.object({ corrected: v.number() }),
  handler: async (ctx) => {
    const result = { corrected: 0 };
    const marker = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", depositAnswerKey))
      .unique();
    if (marker) return result;

    const deposit = helpFaqs.find(({ slug }) => slug === "deposit");
    const rows = await ctx.db.query("faqItems").withIndex("by_order").take(200);
    for (const item of rows) {
      if (deposit && item.answer === oldDepositAnswer) {
        await ctx.db.patch("faqItems", item._id, { answer: deposit.answer });
        result.corrected++;
      }
    }

    await ctx.db.insert("settings", {
      key: depositAnswerKey,
      value: true,
      updatedAt: Date.now(),
    });
    return result;
  },
});
