// @vitest-environment node
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

it("keeps a ticket private, flags staff replies and closes the thread", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: "staff",
      role: "admin",
      isVerified: true,
      createdAt: 1,
      updatedAt: 1,
    });
  });
  const owner = t.withIdentity({ subject: "owner" });
  const staff = t.withIdentity({ subject: "staff" });
  const other = t.withIdentity({ subject: "other" });
  const { ticketId, reference } = await owner.mutation(
    api.support.createTicket,
    {
      topic: "collection",
      message: "Can I collect on Friday?",
    }
  );
  expect(reference).toMatch(/^ABH-/);
  expect(await other.query(api.support.getMyTicket, { ticketId })).toBeNull();
  await expect(
    other.mutation(api.support.replyToTicket, { ticketId, body: "Spy" })
  ).rejects.toThrow();
  await expect(
    owner.mutation(api.support.adminReply, { ticketId, body: "No" })
  ).rejects.toThrow();
  await staff.mutation(api.support.adminReply, {
    ticketId,
    body: "Please call the seller.",
  });
  const ticket = await owner.query(api.support.getMyTicket, { ticketId });
  expect(ticket).toMatchObject({
    newReply: true,
    message: "Can I collect on Friday?",
  });
  const replies = await owner.query(api.support.getReplies, {
    ticketId,
    paginationOpts: { numItems: 10, cursor: null },
  });
  expect(replies.page).toMatchObject([
    { authorRole: "admin", body: "Please call the seller." },
  ]);
  const [firstReply] = replies.page;
  await owner.mutation(api.support.markTicketRead, {
    ticketId,
    replyAt: firstReply?.createdAt ?? 0,
  });
  expect(
    await owner.query(api.support.getMyTicket, { ticketId })
  ).toMatchObject({ newReply: false });
  await staff.mutation(api.support.closeTicket, { ticketId });
  await expect(
    owner.mutation(api.support.replyToTicket, { ticketId, body: "Thanks" })
  ).rejects.toThrow(/closed/i);
  const followUp = await owner.mutation(api.support.createTicket, {
    topic: "collection",
    message: "One more question",
    previousTicketId: ticketId,
  });
  expect(
    await owner.query(api.support.getMyTicket, { ticketId: followUp.ticketId })
  ).toMatchObject({ previousReference: reference });
});

it("rejects retired peer writes and leaves the retained rows alone", async () => {
  const t = convexTest(schema, modules);
  const conversationId = await t.run((ctx) =>
    ctx.db.insert("conversations", {
      buyerId: "owner",
      sellerId: "seller",
      createdAt: 1,
      lastMessageAt: 1,
    })
  );
  const owner = t.withIdentity({ subject: "owner" });
  await expect(
    owner.mutation(api.messages.startConversation, {
      recipientId: "seller",
      initialMessage: "Hi",
    })
  ).rejects.toThrow(/messages have retired/i);
  await expect(
    owner.mutation(api.messages.sendMessage, { conversationId, content: "Hi" })
  ).rejects.toThrow(/messages have retired/i);
  expect(
    await t.run((ctx) => ctx.db.get("conversations", conversationId))
  ).not.toBeNull();
  expect(
    await t.run((ctx) => ctx.db.query("notifications").first())
  ).toBeNull();
});

it("backfills legacy FAQ rows while keeping slugs immutable and unique", async () => {
  const t = convexTest(schema, modules);
  const legacy = await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: "staff",
      role: "admin",
      isVerified: true,
      createdAt: 1,
      updatedAt: 1,
    });
    return ctx.db.insert("faqItems", {
      question: "How do I pay?",
      answer: "By EFT.",
      order: 3,
      isPublished: true,
    });
  });
  const before = (await t.query(api.faq.getPublishedFaqs)).find(
    ({ _id }) => _id === legacy
  )?.slug;
  await t.mutation(internal.faq.migrateHelpFaqs, {});
  const staff = t.withIdentity({ subject: "staff" });
  const duplicate = await staff.mutation(api.admin.faq.createFaqItem, {
    question: "How do I pay?",
    answer: "By EFT.",
    isPublished: false,
  });
  await staff.mutation(api.admin.faq.updateFaqItem, {
    id: legacy,
    question: "Which payment method do I use?",
  });
  const items = await staff.query(api.admin.faq.getAllFaqItems);
  expect(items.find(({ _id }) => _id === legacy)).toMatchObject({
    slug: before,
    topic: "payment",
  });
  expect(items.find(({ _id }) => _id === duplicate)?.slug).not.toBe(before);
  const publicFaq = await t.query(api.faq.getPublishedFaqs);
  expect(publicFaq.some(({ slug }) => slug === "buyer-fees")).toBe(true);
  expect(publicFaq.some(({ _id }) => _id === duplicate)).toBe(false);
});

it("encrypts and registers photos and authorizes each download", async () => {
  vi.stubEnv("DOCUMENT_ENCRYPTION_KEY", btoa("a".repeat(32)));
  try {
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
    const photo = Uint8Array.of(0xff, 0xd8, 0xff, 1, 2, 3);
    const body = (file: Blob) => {
      const data = new FormData();
      data.set("topic", "account");
      data.set("message", "My photo");
      data.set("photo", file, "upload.jpg");
      return data;
    };
    const upload = "/tickets/upload";
    expect((await t.fetch(upload, { method: "POST" })).status).toBe(401);
    const wrongType = await owner.fetch(upload, {
      method: "POST",
      body: body(new Blob(["not a jpeg"], { type: "image/jpeg" })),
    });
    expect(wrongType.status, await wrongType.text()).toBe(415);
    const response = await owner.fetch(upload, {
      method: "POST",
      body: body(new Blob([photo], { type: "image/jpeg" })),
    });
    expect(response.status).toBe(200);
    const result = await owner.query(api.support.getMyTickets, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    const [ticket] = result.page;
    const ticketId = ticket?._id ?? "";
    const file = `/tickets/photo?id=${ticketId}`;
    expect((await t.fetch(file)).status).toBe(401);
    expect(
      (await t.withIdentity({ subject: "other" }).fetch(file)).status
    ).toBe(404);
    const download = await owner.fetch(file);
    expect(download.headers.get("Cache-Control")).toBe("private, no-store");
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(photo);
    expect(
      (await t.withIdentity({ subject: "staff" }).fetch(file)).status
    ).toBe(200);

    const stored = await t.run(async (ctx) => {
      const row = await ctx.db.query("uploads").first();
      if (!row) throw new Error("Missing upload metadata");
      const blob = await ctx.storage.get(row.storageId);
      return {
        row,
        bytes: [
          ...new Uint8Array((await blob?.arrayBuffer()) ?? new ArrayBuffer(0)),
        ],
      };
    });
    expect(stored.row).toMatchObject({
      userId: "owner",
      kind: "ticket_photo",
      ticketId,
    });
    expect(stored.bytes).not.toEqual([...photo]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("offers only related lots and rejects a legacy ticket with an unrelated lot link", async () => {
  const t = convexTest(schema, modules);
  const { bidOn, unrelated } = await t.run(async (ctx) => {
    const lot = {
      title: "Tractor",
      make: "Case",
      model: "JX45T",
      year: 2018,
      operatingHours: 100,
      location: "Pretoria",
      reservePrice: 100,
      currentPrice: 100,
      minIncrement: 10,
      startingPrice: 100,
      sellerId: "another-seller",
      status: "sold",
      images: [],
    } as const;
    const bidOn = await ctx.db.insert("lots", {
      ...lot,
      images: [],
      title: "Lot bid on",
    });
    await ctx.db.insert("lots", {
      ...lot,
      images: [],
      title: "Lot won",
      winnerId: "owner",
    });
    await ctx.db.insert("lots", {
      ...lot,
      images: [],
      title: "Lot sold",
      sellerId: "owner",
    });
    const unrelated = await ctx.db.insert("lots", { ...lot, images: [] });
    await ctx.db.insert("bids", {
      lotId: bidOn,
      bidderId: "owner",
      amount: 100,
      timestamp: 1,
    });
    return { bidOn, unrelated };
  });
  const owner = t.withIdentity({ subject: "owner" });
  expect(
    (await owner.query(api.support.getTicketLots))
      .map(({ title }) => title)
      .sort()
  ).toEqual(["Lot bid on", "Lot sold", "Lot won"]);
  await expect(
    owner.mutation(api.support.createTicket, {
      topic: "bidding",
      message: "An unrelated lot",
      lotId: unrelated,
    })
  ).rejects.toThrow(/choose a lot/i);
  const { ticketId } = await owner.mutation(api.support.createTicket, {
    topic: "bidding",
    message: "My lot",
    lotId: bidOn,
  });
  expect(
    await owner.query(api.support.getMyTicket, { ticketId })
  ).toMatchObject({ lot: { id: bidOn } });
  await t.run((ctx) =>
    ctx.db.patch("supportTickets", ticketId, { lotId: unrelated })
  );
  expect(
    await owner.query(api.support.getMyTicket, { ticketId })
  ).toMatchObject({ lot: null });
});

it("records distinct reply notices, honours all-off push preferences, and keeps internal resolution out of replies", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("profiles", {
      userId: "staff",
      role: "admin",
      isVerified: true,
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert("userPreferences", {
      userId: "owner",
      updatedAt: 1,
      notificationsWatchedLots: false,
      notificationsLotsWon: false,
      notificationsSalesOpening: false,
    });
    await ctx.db.insert("pushSubscriptions", {
      userId: "owner",
      endpoint: "https://fcm.googleapis.com/test",
      p256dh: "key",
      auth: "auth",
      createdAt: 1,
    });
  });
  const owner = t.withIdentity({ subject: "owner" });
  const staff = t.withIdentity({ subject: "staff" });
  const { ticketId } = await owner.mutation(api.support.createTicket, {
    topic: "selling",
    message: "Could you check?",
  });
  await staff.mutation(api.support.adminReply, {
    ticketId,
    body: "Your listing is ready.",
  });
  expect(
    await staff.query(api.support.adminGetTicket, { ticketId })
  ).toMatchObject({ userId: "owner" });
  await staff.mutation(api.admin.resolveTicket, {
    ticketId,
    resolution: "Internal admin note",
  });
  const replies = await owner.query(api.support.getReplies, {
    ticketId,
    paginationOpts: { cursor: null, numItems: 10 },
  });
  expect(replies.page.map(({ body }) => body)).toEqual([
    "Your listing is ready.",
  ]);
  expect(
    await owner.query(api.support.getMyTicket, { ticketId })
  ).toMatchObject({ status: "resolved" });
  const adminList = await staff.query(api.admin.getTickets, {
    paginationOpts: { cursor: null, numItems: 10 },
  });
  const [firstTicket] = adminList.page;
  expect(firstTicket?._id).toBe(ticketId);
  const records = await t.run(async (ctx) => ({
    notification: await ctx.db.query("notifications").first(),
    push: await ctx.db.system.query("_scheduled_functions").first(),
    audit: await ctx.db.query("auditLogs").take(10),
  }));
  expect(records.notification).toMatchObject({
    type: "support_reply",
    recipientId: "owner",
    title: "AgriBid replied: Selling",
    link: `/support/tickets/${ticketId}`,
  });
  expect(records.push).toBeNull();
  expect(records.audit.map(({ action }) => action)).toEqual([
    "REPLY_SUPPORT_TICKET",
    "RESOLVE_TICKET",
  ]);
});
