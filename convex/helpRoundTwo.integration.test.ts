// @vitest-environment node
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, it } from "vitest";

import { api, internal } from "./_generated/api";
import schema from "./schema";
import { helpFaqs } from "./lib/helpFaqs";

const modules = import.meta.glob("./**/*.*s");
const page = { numItems: 2, cursor: null };

it("sorts the staff queue and presents the newest replies first", async () => {
  const t = convexTest(schema, modules);
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId: "staff",
      role: "admin",
      isVerified: true,
      createdAt: 1,
      updatedAt: 1,
    })
  );
  const owner = t.withIdentity({ subject: "owner" });
  const staff = t.withIdentity({ subject: "staff" });
  const { ticketId } = await owner.mutation(api.support.createTicket, {
    topic: "selling",
    message: "First",
  });
  const newer = await owner.mutation(api.support.createTicket, {
    topic: "account",
    message: "Second",
  });
  await expect(
    owner.query(api.support.adminQueue, {
      status: "open",
      paginationOpts: page,
    })
  ).rejects.toThrow();
  const open = await staff.query(api.support.adminQueue, {
    status: "open",
    paginationOpts: page,
  });
  expect(open.page.map(({ _id }) => _id)).toEqual([ticketId, newer.ticketId]);
  for (let n = 0; n < 10; n++) {
    await owner.mutation(api.support.replyToTicket, {
      ticketId,
      body: String(n),
    });
  }
  const replies = await owner.query(api.support.getReplies, {
    ticketId,
    paginationOpts: page,
  });
  expect(replies.page.map(({ body }) => body)).toEqual(["9", "8"]);
  const adminReplies = await staff.query(api.support.adminGetReplies, {
    ticketId,
    paginationOpts: page,
  });
  expect(adminReplies.page).toEqual(replies.page);
  await expect(
    owner.mutation(api.support.replyToTicket, {
      ticketId: newer.ticketId,
      body: "Too many",
    })
  ).rejects.toThrow(/too quickly/i);
  await staff.mutation(api.support.adminReply, {
    ticketId,
    body: "Staff response",
  });
  expect(
    await owner.query(api.userActivity.getSellerActivity, { userId: "owner" })
  ).toEqual([]);
  await t.run((ctx) =>
    ctx.db.patch("supportTickets", ticketId, { replyCount: 200 })
  );
  await expect(
    staff.mutation(api.support.adminReply, { ticketId, body: "Over cap" })
  ).rejects.toThrow(/reply limit/i);
  await staff.mutation(api.support.closeTicket, { ticketId });
  const closed = await staff.query(api.support.adminQueue, {
    status: "closed",
    paginationOpts: page,
  });
  expect(closed.page.map(({ _id }) => _id)).toEqual([ticketId]);
});

it("adopts an existing answer, unpublishes stale seeds and respects deletions", async () => {
  const t = convexTest(schema, modules);
  const approved = helpFaqs.find(({ slug }) => slug === "buyer-fees");
  if (!approved) throw new Error("Missing buyer fees");
  const { adopted, obsolete } = await t.run(async (ctx) => ({
    adopted: await ctx.db.insert("faqItems", {
      question: approved.question,
      answer: "Edited fees",
      isPublished: true,
      order: 0,
    }),
    obsolete: await ctx.db.insert("faqItems", {
      question: "What payment methods are accepted?",
      answer:
        "Payment terms are agreed directly between buyer and seller after a successful auction.",
      isPublished: true,
      order: 0,
    }),
  }));
  await t.mutation(internal.faq.migrateHelpFaqs, {});
  const rows = await t.query(api.faq.getPublishedFaqs);
  expect(rows.find(({ slug }) => slug === "buyer-fees")).toMatchObject({
    _id: adopted,
    answer: "Edited fees",
  });
  expect(rows.some(({ _id }) => _id === obsolete)).toBe(false);
  expect(new Set(rows.map(({ order }) => order)).size).toBe(rows.length);
  expect(
    (await t.run((ctx) => ctx.db.get("faqItems", obsolete)))?.isPublished
  ).toBe(false);
  await t.run((ctx) => ctx.db.delete("faqItems", adopted));
  await t.mutation(internal.faq.migrateHelpFaqs, {});
  expect(
    (await t.query(api.faq.getPublishedFaqs)).some(
      ({ slug }) => slug === "buyer-fees"
    )
  ).toBe(false);
});
