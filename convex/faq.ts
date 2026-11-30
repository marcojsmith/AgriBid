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
