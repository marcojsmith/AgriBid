import { v } from "convex/values";

import { query, mutation } from "../_generated/server";
import { requireAdmin } from "../lib/auth";
import { faqItemValidator } from "../faq";
import { ensureFaqMetadata } from "../lib/helpFaqs";
import { faqTopicValidator } from "../lib/helpTopics";

/**
 * Return all FAQ items (published and draft) in ascending order.
 * Admin only.
 */
export const getAllFaqItems = query({
  args: {},
  returns: v.array(faqItemValidator),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.db
      .query("faqItems")
      .withIndex("by_order")
      .order("asc")
      .take(200);
  },
});

/**
 * Create a new FAQ item.
 * Admin only.
 */
export const createFaqItem = mutation({
  args: {
    question: v.string(),
    answer: v.string(),
    isPublished: v.boolean(),
    topic: v.optional(faqTopicValidator),
  },
  returns: v.id("faqItems"),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const last = await ctx.db
      .query("faqItems")
      .withIndex("by_order")
      .order("desc")
      .first();
    const id = await ctx.db.insert("faqItems", {
      ...args,
      order: (last?.order ?? -1) + 1,
    });
    await ctx.db.patch(
      "faqItems",
      id,
      await ensureFaqMetadata(ctx, { _id: id, ...args }, false)
    );
    return id;
  },
});

/**
 * Update an existing FAQ item.
 * Admin only.
 */
export const updateFaqItem = mutation({
  args: {
    id: v.id("faqItems"),
    question: v.optional(v.string()),
    answer: v.optional(v.string()),
    order: v.optional(v.number()),
    isPublished: v.optional(v.boolean()),
    topic: v.optional(faqTopicValidator),
  },
  returns: v.null(),
  handler: async (ctx, { id, ...patch }) => {
    await requireAdmin(ctx);
    const existing = await ctx.db.get("faqItems", id);
    if (!existing) throw new Error("FAQ item not found");
    await ctx.db.patch("faqItems", id, {
      ...patch,
      ...(await ensureFaqMetadata(ctx, {
        ...existing,
        topic: patch.topic ?? existing.topic,
      })),
    });
    return null;
  },
});

/**
 * Delete a FAQ item permanently.
 * Admin only.
 */
export const deleteFaqItem = mutation({
  args: { id: v.id("faqItems") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    await ctx.db.delete("faqItems", id);
    return null;
  },
});

/**
 * Reorder FAQ items by reassigning order values 0, 1, 2, …
 * Accepts an array of IDs in the desired display order.
 * Admin only.
 */
export const reorderFaqItems = mutation({
  args: { orderedIds: v.array(v.id("faqItems")) },
  returns: v.null(),
  handler: async (ctx, { orderedIds }) => {
    await requireAdmin(ctx);
    if (orderedIds.length > 200)
      throw new Error("Too many FAQ items to reorder.");
    const fetched = await Promise.all(
      orderedIds.map(async (id) => ({
        id,
        item: await ctx.db.get("faqItems", id),
      }))
    );
    for (const { id, item } of fetched) {
      if (!item) throw new Error(`FAQ item ${id} not found`);
    }
    await Promise.all(
      fetched.map(({ id }, index) =>
        ctx.db.patch("faqItems", id, { order: index })
      )
    );
    return null;
  },
});
