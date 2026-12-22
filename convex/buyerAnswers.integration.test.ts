// @vitest-environment node
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api, internal } from "./_generated/api";
import { helpFaqs } from "./lib/helpFaqs";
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

  it("never republishes a row an admin unpublished", async () => {
    const { t, ids, row } = await setup(oldBidding, oldClosing);
    await t.run(async (ctx) => {
      await ctx.db.patch("faqItems", ids.bidding, { isPublished: false });
      await ctx.db.patch("faqItems", ids.closing, { isPublished: false });
    });
    await expect(
      t.mutation(internal.faq.installBuyerAnswers, {})
    ).resolves.toEqual({ installed: 3, corrected: 1, retired: 0 });
    expect((await row(ids.bidding))?.isPublished).toBe(false);
    expect((await row(ids.closing))?.isPublished).toBe(false);
  });

  it("keeps an admin's order and adds the new answers after it", async () => {
    const { t, ids, row } = await setup(oldBidding, oldClosing);
    await t.run(async (ctx) => {
      await ctx.db.patch("faqItems", ids.bidding, { order: 7 });
      await ctx.db.patch("faqItems", ids.closing, { order: 0 });
    });
    await t.mutation(internal.faq.installBuyerAnswers, {});
    expect((await row(ids.bidding))?.order).toBe(7);
    expect((await row(ids.closing))?.order).toBe(0);
    const published = await t.query(api.faq.getPublishedFaqs);
    expect(published.map(({ order }) => order)).toEqual([0, 8, 9, 10]);
  });

  it.each(["before", "after"])(
    "leaves one copy of each answer when run %s migrateHelpFaqs",
    async (when) => {
      const t = convexTest(schema, modules);
      const bidding = await t.run((ctx) =>
        ctx.db.insert("faqItems", {
          question: "How does the bidding process work?",
          answer: oldBidding,
          isPublished: true,
          order: 0,
        })
      );
      const order = [
        internal.faq.installBuyerAnswers,
        internal.faq.migrateHelpFaqs,
      ];
      if (when === "after") order.reverse();
      for (const migration of order) await t.mutation(migration, {});

      const published = await t.query(api.faq.getPublishedFaqs);
      const slugs = published.map(({ slug }) => slug);
      expect(slugs.sort()).toEqual(helpFaqs.map(({ slug }) => slug).sort());
      expect(new Set(published.map((item) => item.order)).size).toBe(
        published.length
      );
      expect(
        (await t.run((ctx) => ctx.db.get("faqItems", bidding)))?.isPublished
      ).toBe(false);
    }
  );
});

const oldDeposit =
  "When a deposit is required, pay it by EFT. It counts towards your first won lot. If you don’t buy, the refund goes back to the account you paid from.";

describe("correctDepositAnswer", () => {
  async function seeded(answer: string) {
    const t = convexTest(schema, modules);
    const id = await t.run((ctx) =>
      ctx.db.insert("faqItems", {
        question: "How does the deposit work?",
        slug: "deposit",
        topic: "payment",
        answer,
        isPublished: true,
        order: 1,
      })
    );
    const read = async () =>
      (await t.run((ctx) => ctx.db.get("faqItems", id)))?.answer;
    return { t, id, read };
  }

  it("replaces the unmodified seed text, once", async () => {
    const { t, id, read } = await seeded(oldDeposit);
    await expect(
      t.mutation(internal.faq.correctDepositAnswer, {})
    ).resolves.toEqual({ corrected: 1 });
    expect(await read()).toBe(
      "When a deposit is required, pay it by EFT. It counts towards your first won lot. If you don’t buy, ask for a refund under Account, Deposit. It goes back to the account you paid from."
    );

    await t.run((ctx) => ctx.db.patch("faqItems", id, { answer: oldDeposit }));
    await expect(
      t.mutation(internal.faq.correctDepositAnswer, {})
    ).resolves.toEqual({ corrected: 0 });
    expect(await read()).toBe(oldDeposit);
  });

  it("leaves an admin-edited answer alone", async () => {
    const { t, read } = await seeded(`${oldDeposit} Call us.`);
    await expect(
      t.mutation(internal.faq.correctDepositAnswer, {})
    ).resolves.toEqual({ corrected: 0 });
    expect(await read()).toBe(`${oldDeposit} Call us.`);
  });
});
