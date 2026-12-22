// @vitest-environment node
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const oldBidding =
  "Each auction lists a starting price and minimum bid increment. Place your bid before the countdown timer reaches zero. The highest bid when the timer expires wins — if the reserve price has been met.";
const oldClosing =
  "A bid in the last 2 minutes extends that lot’s closing time by 2 minutes.";

async function setup(bidding: string, closing: string) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => ({
    bidding: await ctx.db.insert("faqItems", {
      question: "How does the bidding process work?",
      answer: bidding,
      isPublished: true,
      order: 1,
    }),
    closing: await ctx.db.insert("faqItems", {
      question: "Why did the closing time change?",
      slug: "closing",
      topic: "buying",
      answer: closing,
      isPublished: true,
      order: 2,
    }),
  }));
  const row = (id: typeof ids.bidding) =>
    t.run((ctx) => ctx.db.get("faqItems", id));
  return { t, ids, row };
}

describe("installBuyerAnswers", () => {
  it("installs the answers and replaces unmodified seed text", async () => {
    const { t, ids, row } = await setup(oldBidding, oldClosing);
    await expect(
      t.mutation(internal.faq.installBuyerAnswers, {})
    ).resolves.toEqual({ installed: 3, corrected: 1, retired: 1 });

    expect((await row(ids.bidding))?.isPublished).toBe(false);
    expect((await row(ids.closing))?.answer).toBe(
      "A bid in the last 2 minutes restarts that lot’s 2-minute countdown."
    );
    const published = await t.query(api.faq.getPublishedFaqs);
    expect(published.map(({ slug }) => slug)).toEqual([
      "closing",
      "how-to-bid",
      "cancel-bid",
      "viewing",
    ]);
    expect(new Set(published.map(({ order }) => order)).size).toBe(4);
  });

  it("leaves admin-edited rows alone", async () => {
    const { t, ids, row } = await setup(`${oldBidding} Call us.`, "Our words");
    await expect(
      t.mutation(internal.faq.installBuyerAnswers, {})
    ).resolves.toEqual({ installed: 3, corrected: 0, retired: 0 });
    expect(await row(ids.bidding)).toMatchObject({
      isPublished: true,
      answer: `${oldBidding} Call us.`,
    });
    expect((await row(ids.closing))?.answer).toBe("Our words");
  });

  it("does nothing on a second run, so a deleted answer stays deleted", async () => {
    const { t } = await setup(oldBidding, oldClosing);
    await t.mutation(internal.faq.installBuyerAnswers, {});
    await t.run(async (ctx) => {
      const viewing = await ctx.db
        .query("faqItems")
        .withIndex("by_slug", (q) => q.eq("slug", "viewing"))
        .unique();
      if (viewing) await ctx.db.delete("faqItems", viewing._id);
    });
    await expect(
      t.mutation(internal.faq.installBuyerAnswers, {})
    ).resolves.toEqual({ installed: 0, corrected: 0, retired: 0 });
    const published = await t.query(api.faq.getPublishedFaqs);
    expect(published.some(({ slug }) => slug === "viewing")).toBe(false);
  });

  it("does not duplicate an answer that already exists", async () => {
    const t = convexTest(schema, modules);
    await t.run((ctx) =>
      ctx.db.insert("faqItems", {
        question: "Can I cancel a bid?",
        slug: "cancel-bid",
        answer: "Ours",
        isPublished: true,
        order: 0,
      })
    );
    await expect(
      t.mutation(internal.faq.installBuyerAnswers, {})
    ).resolves.toEqual({ installed: 2, corrected: 0, retired: 0 });
  });
});
