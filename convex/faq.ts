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

/** Backfill FAQ metadata by page, then insert the approved answers if missing. */
export const migrateHelpFaqs = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("faqItems").paginate({
      cursor: cursor ?? null,
      numItems: 50,
    });
    for (const item of page.page) {
      if (item.topic === undefined || item.slug === undefined) {
        await ctx.db.patch(
          "faqItems",
          item._id,
          await ensureFaqMetadata(ctx, item)
        );
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.faq.migrateHelpFaqs, {
        cursor: page.continueCursor,
      });
      return null;
    }
    for (const [order, item] of helpFaqs.entries()) {
      const existing = await ctx.db
        .query("faqItems")
        .withIndex("by_slug", (q) => q.eq("slug", item.slug))
        .first();
      if (!existing)
        await ctx.db.insert("faqItems", { ...item, order, isPublished: true });
    }
    return null;
  },
});
