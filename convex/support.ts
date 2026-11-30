import { ConvexError, v } from "convex/values";
import { paginationOptsValidator, type PaginationOptions } from "convex/server";

import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  getAuthenticatedUserId,
  requireAdmin,
  resolveUserId,
  tryRequireAdmin,
} from "./lib/auth";
import { countUpTo, getCounter, logAudit, updateCounter } from "./admin_utils";
import {
  MAX_SUPPORT_TICKETS_PER_WINDOW,
  SUPPORT_RATE_LIMIT_WINDOW_MS,
  SUPPORT_TICKET_MAX_MESSAGE_LENGTH,
} from "./constants";
import {
  ticketTopics,
  ticketTopicValidator,
  ticketPhotoTypeValidator,
} from "./lib/helpTopics";
import { registerUploadFor } from "./lib/uploads";
import { resolveUrlCached } from "./image_cache";
import { notifyUser } from "./lib/notify";
import { pushSwitchAllows, pushToUser } from "./lib/pushToUser";
import type { Doc, Id } from "./_generated/dataModel";

const maxTicketReplies = 200;
const customerReplyLimit = 10;
const customerReplyWindow = 10 * 60 * 1000;

const statusValidator = v.union(
  v.literal("open"),
  v.literal("resolved"),
  v.literal("closed")
);
const authorRoleValidator = v.union(v.literal("customer"), v.literal("admin"));
const lotSummary = v.object({
  id: v.id("lots"),
  title: v.string(),
  lotNumber: v.optional(v.number()),
  image: v.optional(v.string()),
});
const summary = {
  _id: v.id("supportTickets"),
  reference: v.string(),
  subject: v.string(),
  topic: v.optional(ticketTopicValidator),
  status: statusValidator,
  updatedAt: v.number(),
  newReply: v.boolean(),
  lot: v.union(lotSummary, v.null()),
};
const replyFields = v.object({
  _id: v.id("supportTicketMessages"),
  authorRole: authorRoleValidator,
  body: v.string(),
  createdAt: v.number(),
});

const detail = {
  ...summary,
  message: v.string(),
  createdAt: v.number(),
  closedAt: v.optional(v.number()),
  previousReference: v.optional(v.string()),
  hasPhoto: v.boolean(),
  lastStaffReply: v.optional(replyFields),
};
const pageMetadata = {
  isDone: v.boolean(),
  continueCursor: v.string(),
  pageStatus: v.optional(
    v.union(v.literal("SplitRequired"), v.literal("SplitRecommended"), v.null())
  ),
  splitCursor: v.optional(v.union(v.string(), v.null())),
};
const creationFields = {
  topic: ticketTopicValidator,
  message: v.string(),
  lotId: v.optional(v.id("lots")),
  previousTicketId: v.optional(v.id("supportTickets")),
};
const creationResult = v.object({
  ticketId: v.id("supportTickets"),
  reference: v.string(),
});
const photoValidator = v.object({
  storageId: v.id("_storage"),
  contentType: ticketPhotoTypeValidator,
});

function messageBody(body: string): string {
  const cleaned = body.trim();
  if (!cleaned || cleaned.length > SUPPORT_TICKET_MAX_MESSAGE_LENGTH) {
    throw new ConvexError(
      `Enter a message of 1 to ${String(SUPPORT_TICKET_MAX_MESSAGE_LENGTH)} characters.`
    );
  }
  return cleaned;
}

function referenceOf(ticket: Doc<"supportTickets">) {
  return ticket.reference ?? `ABH-L${ticket._id.slice(-10).toUpperCase()}`;
}

async function ownTicket(ctx: QueryCtx, id: string) {
  const userId = await getAuthenticatedUserId(ctx);
  const ticketId = ctx.db.normalizeId("supportTickets", id);
  const ticket = ticketId ? await ctx.db.get("supportTickets", ticketId) : null;
  return ticket?.userId === userId ? ticket : null;
}

function requireOpen(ticket: Doc<"supportTickets"> | null) {
  if (!ticket) throw new ConvexError("Ticket not found.");
  if (ticket.status !== "open") throw new ConvexError("This ticket is closed.");
  return ticket;
}

async function describeLot(
  ctx: QueryCtx,
  lot: Doc<"lots">,
  includeImage: boolean
) {
  const [cover] = Array.isArray(lot.images) ? lot.images : [lot.images.front];
  const storageRef = cover
    ? ctx.db.system.normalizeId("_storage", cover)
    : null;
  const image =
    includeImage && cover && (storageRef || /^https:\/\//i.test(cover))
      ? await resolveUrlCached(ctx.storage, cover)
      : undefined;
  return { id: lot._id, title: lot.title, lotNumber: lot.lotNumber, image };
}

async function describeTicket(ctx: QueryCtx, ticket: Doc<"supportTickets">) {
  const lot = ticket.lotId
    ? await findRelevantLot(ctx, ticket.userId, ticket.lotId)
    : null;
  return {
    _id: ticket._id,
    reference: referenceOf(ticket),
    subject: ticket.subject,
    topic: ticket.topic,
    status: ticket.status,
    updatedAt: ticket.updatedAt,
    newReply: (ticket.lastReplyAt ?? 0) > (ticket.lastReadAt ?? 0),
    lot: lot ? await describeLot(ctx, lot, true) : null,
  };
}

async function describeDetail(ctx: QueryCtx, ticket: Doc<"supportTickets">) {
  return {
    ...(await describeTicket(ctx, ticket)),
    message: ticket.message,
    createdAt: ticket.createdAt,
    closedAt: ticket.closedAt,
    previousReference: ticket.previousReference,
    hasPhoto: ticket.photo !== undefined,
  };
}

async function findRelevantLot(
  ctx: QueryCtx,
  userId: string,
  lotId: Id<"lots">
) {
  const lot = await ctx.db.get("lots", lotId);
  if (lot?.sellerId === userId || lot?.winnerId === userId) return lot;
  const bid =
    lot &&
    (await ctx.db
      .query("bids")
      .withIndex("by_bidder_lot", (q) =>
        q.eq("bidderId", userId).eq("lotId", lotId)
      )
      .first());
  return bid ? lot : null;
}

async function saveTicket(
  ctx: MutationCtx,
  userId: string,
  args: {
    topic: typeof ticketTopicValidator.type;
    message: string;
    lotId?: Id<"lots">;
    previousTicketId?: Id<"supportTickets">;
  },
  photo?: typeof photoValidator.type
) {
  const message = messageBody(args.message);
  const now = Date.now();
  const from = args.previousTicketId
    ? await ctx.db.get("supportTickets", args.previousTicketId)
    : null;
  if (
    args.previousTicketId &&
    (from?.userId !== userId || from.status === "open")
  ) {
    throw new ConvexError("Previous ticket not found.");
  }
  if (args.lotId && !(await findRelevantLot(ctx, userId, args.lotId))) {
    throw new ConvexError("Choose a lot you bid on, won or sell.");
  }

  const recent = await ctx.db
    .query("supportTickets")
    .withIndex("by_user_createdAt", (q) =>
      q
        .eq("userId", userId)
        .gte("createdAt", now - SUPPORT_RATE_LIMIT_WINDOW_MS)
    )
    .take(MAX_SUPPORT_TICKETS_PER_WINDOW);
  if (recent.length >= MAX_SUPPORT_TICKETS_PER_WINDOW) {
    throw new ConvexError(
      "You're creating support tickets too quickly. Please wait before submitting another ticket."
    );
  }

  const ticketId = await ctx.db.insert("supportTickets", {
    userId,
    topic: args.topic,
    subject:
      ticketTopics.find(([topic]) => topic === args.topic)?.[1] ?? "General",
    message,
    lotId: args.lotId,
    previousReference: from ? referenceOf(from) : undefined,
    status: "open",
    createdAt: now,
    updatedAt: now,
    photo,
  });
  // Use the existing transactional support counter to allocate stable references.
  await updateCounter(ctx, "support", "open", 1);
  await updateCounter(ctx, "supportTicketSequence", "total", 1);
  const sequence = (await getCounter(ctx, "supportTicketSequence"))?.total;
  if (sequence === undefined) throw new Error("Ticket sequence unavailable.");
  await updateCounter(ctx, "support", "total", 1);
  const reference = `ABH-${String(sequence)}`;
  await ctx.db.patch("supportTickets", ticketId, { reference });
  return { ticketId, reference };
}

/** Create a ticket for the signed-in customer. */
export const createTicket = mutation({
  args: creationFields,
  returns: creationResult,
  handler: async (ctx, args) =>
    saveTicket(ctx, await getAuthenticatedUserId(ctx), args),
});

/** Store an already encrypted photo and create its owning ticket atomically. */
export const createTicketWithPhoto = internalMutation({
  args: { ...creationFields, photo: photoValidator },
  returns: creationResult,
  handler: async (ctx, { photo, ...args }) => {
    const userId = await getAuthenticatedUserId(ctx);
    const row = await registerUploadFor(
      ctx,
      userId,
      photo.storageId,
      "ticket_photo"
    );
    if (row?.kind !== "ticket_photo" || row.ticketId !== undefined) {
      throw new ConvexError("Upload the photo again.");
    }
    const result = await saveTicket(ctx, userId, args, photo);
    await ctx.db.patch("uploads", row._id, { ticketId: result.ticketId });
    return result;
  },
});

/** Authorize the private download before returning its storage pointer. */
export const getTicketPhoto = internalQuery({
  args: { ticketId: v.string() },
  returns: v.union(photoValidator, v.null()),
  handler: async (ctx, { ticketId }) => {
    const owned = await ownTicket(ctx, ticketId);
    if (owned) return owned.photo ?? null;
    if (!(await tryRequireAdmin(ctx)).authorized) return null;
    const id = ctx.db.normalizeId("supportTickets", ticketId);
    return (id ? await ctx.db.get("supportTickets", id) : null)?.photo ?? null;
  },
});

/** List recent lots associated with the signed-in seller, winner or bidder. */
export const getTicketLots = query({
  args: {},
  returns: v.array(lotSummary),
  handler: async (ctx) => {
    const userId = await getAuthenticatedUserId(ctx);
    const [sold, won, bids] = await Promise.all([
      ctx.db
        .query("lots")
        .withIndex("by_seller_createdAt", (q) => q.eq("sellerId", userId))
        .order("desc")
        .take(50),
      ctx.db
        .query("lots")
        .withIndex("by_winner", (q) => q.eq("winnerId", userId))
        .order("desc")
        .take(50),
      ctx.db
        .query("bids")
        .withIndex("by_bidder_timestamp", (q) => q.eq("bidderId", userId))
        .order("desc")
        .take(100),
    ]);
    const ids = new Set([
      ...sold.map((lot) => lot._id),
      ...won.map((lot) => lot._id),
    ]);
    const bidIds = [...new Set(bids.map((bid) => bid.lotId))].filter(
      (id) => !ids.has(id)
    );
    const bidLots = await Promise.all(
      bidIds.map((id) => ctx.db.get("lots", id))
    );
    const relevant = new Map(
      [...sold, ...won, ...bidLots.filter((lot) => lot !== null)].map((lot) => [
        lot._id,
        lot,
      ])
    );
    return Promise.all(
      [...relevant.values()].map((lot) => describeLot(ctx, lot, false))
    );
  },
});

function boundedPage(opts: PaginationOptions): PaginationOptions {
  return {
    ...opts,
    numItems: Math.min(opts.numItems, 50),
    maximumRowsRead: 100,
  };
}

/** List only the signed-in customer's ticket summaries, most recently updated first. */
export const getMyTickets = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(statusValidator),
  },
  returns: v.object({
    ...pageMetadata,
    page: v.array(v.object(summary)),
    totalCount: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await getAuthenticatedUserId(ctx);
    const { status } = args;
    const base = () =>
      status === undefined
        ? ctx.db
            .query("supportTickets")
            .withIndex("by_user_updatedAt", (q) => q.eq("userId", userId))
        : ctx.db
            .query("supportTickets")
            .withIndex("by_user_status_updatedAt", (q) =>
              q.eq("userId", userId).eq("status", status)
            );
    const batch = await base()
      .order("desc")
      .paginate(boundedPage(args.paginationOpts));
    return {
      ...batch,
      page: await Promise.all(
        batch.page.map((ticket) => describeTicket(ctx, ticket))
      ),
      totalCount: (await countUpTo(base(), 100)).count,
    };
  },
});

/** Return the customer's ticket and original message. */
export const getMyTicket = query({
  args: { ticketId: v.string() },
  returns: v.union(v.object(detail), v.null()),
  handler: async (ctx, { ticketId }) => {
    const ticket = await ownTicket(ctx, ticketId);
    if (!ticket) return null;
    const at = ticket.lastReplyAt;
    const reply =
      at === undefined
        ? null
        : await ctx.db
            .query("supportTicketMessages")
            .withIndex("by_ticket_createdAt", (q) =>
              q.eq("ticketId", ticket._id).eq("createdAt", at)
            )
            .first();
    const lastStaffReply = reply
      ? {
          _id: reply._id,
          authorRole: reply.authorRole,
          body: reply.body,
          createdAt: reply.createdAt,
        }
      : undefined;
    return { ...(await describeDetail(ctx, ticket)), lastStaffReply };
  },
});

const replyPage = v.object({
  ...pageMetadata,
  page: v.array(replyFields),
});

async function readReplies(
  ctx: QueryCtx,
  ticketId: Id<"supportTickets">,
  opts: PaginationOptions
) {
  const batch = await ctx.db
    .query("supportTicketMessages")
    .withIndex("by_ticket_createdAt", (q) => q.eq("ticketId", ticketId))
    .order("desc")
    .paginate(boundedPage(opts));
  return {
    ...batch,
    page: batch.page.map(({ _id, authorRole, body, createdAt }) => ({
      _id,
      authorRole,
      body,
      createdAt,
    })),
  };
}

/** Page through the customer's replies newest first. */
export const getReplies = query({
  args: {
    ticketId: v.id("supportTickets"),
    paginationOpts: paginationOptsValidator,
  },
  returns: replyPage,
  handler: async (ctx, { ticketId, paginationOpts }) => {
    const ticket = await ownTicket(ctx, ticketId);
    if (!ticket) throw new ConvexError("Ticket not found.");
    return readReplies(ctx, ticketId, paginationOpts);
  },
});

/** Paginate the requested staff queue, including legacy resolutions separately. */
export const adminQueue = query({
  args: { status: statusValidator, paginationOpts: paginationOptsValidator },
  returns: v.object({
    ...pageMetadata,
    page: v.array(
      v.object({
        ...summary,
        customerName: v.optional(v.string()),
        queuedAt: v.number(),
      })
    ),
  }),
  handler: async (ctx, { status, paginationOpts }) => {
    await requireAdmin(ctx);
    const queue =
      status === "open"
        ? ctx.db
            .query("supportTickets")
            .withIndex("by_status_createdAt", (q) => q.eq("status", status))
            .order("asc")
        : status === "closed"
          ? ctx.db
              .query("supportTickets")
              .withIndex("by_status_closedAt", (q) => q.eq("status", status))
              .order("desc")
          : ctx.db
              .query("supportTickets")
              .withIndex("by_status_closedAt", (q) => q.eq("status", status))
              .order("desc");
    const batch = await queue.paginate(boundedPage(paginationOpts));
    const page = await Promise.all(
      batch.page.map(async (ticket) => {
        const profile = await ctx.db
          .query("profiles")
          .withIndex("by_userId", (q) => q.eq("userId", ticket.userId))
          .first();
        return {
          ...(await describeTicket(ctx, ticket)),
          customerName: profile?.name,
          queuedAt:
            ticket.status === "open"
              ? ticket.createdAt
              : (ticket.closedAt ?? ticket.updatedAt),
        };
      })
    );
    return { ...batch, page };
  },
});

/** Normalize form IDs before any photo is stored. */
export const normalizeTicketLinks = internalQuery({
  args: { lot: v.optional(v.string()), previous: v.optional(v.string()) },
  returns: v.object({
    lotId: v.optional(v.id("lots")),
    previousTicketId: v.optional(v.id("supportTickets")),
  }),
  handler: async (ctx, { lot, previous }) => {
    await getAuthenticatedUserId(ctx);
    const lotId = lot ? ctx.db.normalizeId("lots", lot) : undefined;
    const previousTicketId = previous
      ? ctx.db.normalizeId("supportTickets", previous)
      : undefined;
    if (lotId === null) throw new ConvexError("Choose a valid lot.");
    if (previousTicketId === null)
      throw new ConvexError("Choose a valid previous ticket.");
    return { lotId, previousTicketId };
  },
});

/** Read a ticket and its owner as an admin. */
export const adminGetTicket = query({
  args: { ticketId: v.id("supportTickets") },
  returns: v.union(
    v.object({
      ...detail,
      userId: v.string(),
      customerName: v.optional(v.string()),
    }),
    v.null()
  ),
  handler: async (ctx, { ticketId }) => {
    await requireAdmin(ctx);
    const ticket = await ctx.db.get("supportTickets", ticketId);
    if (!ticket) return null;
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", ticket.userId))
      .first();
    return {
      ...(await describeDetail(ctx, ticket)),
      userId: ticket.userId,
      customerName: profile?.name,
    };
  },
});

/** Page through replies for the admin inbox. */
export const adminGetReplies = query({
  args: {
    ticketId: v.id("supportTickets"),
    paginationOpts: paginationOptsValidator,
  },
  returns: replyPage,
  handler: async (ctx, { ticketId, paginationOpts }) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get("supportTickets", ticketId)))
      throw new ConvexError("Ticket not found.");
    return readReplies(ctx, ticketId, paginationOpts);
  },
});

async function addReply(
  ctx: MutationCtx,
  ticket: Doc<"supportTickets">,
  userId: string,
  role: typeof authorRoleValidator.type,
  body: string
) {
  const count =
    ticket.replyCount ??
    (
      await ctx.db
        .query("supportTicketMessages")
        .withIndex("by_ticket_createdAt", (q) => q.eq("ticketId", ticket._id))
        .take(maxTicketReplies)
    ).length;
  if (count >= maxTicketReplies)
    throw new ConvexError(
      "This ticket has reached its reply limit. Start a new ticket in Contact us."
    );
  const createdAt = Math.max(Date.now(), ticket.updatedAt + 1);
  await ctx.db.insert("supportTicketMessages", {
    ticketId: ticket._id,
    authorId: userId,
    authorRole: role,
    body: messageBody(body),
    createdAt,
  });
  await ctx.db.patch("supportTickets", ticket._id, {
    updatedAt: createdAt,
    replyCount: count + 1,
    ...(role === "admin" ? { lastReplyAt: createdAt } : {}),
  });
}

/** Reply to the caller's open ticket. */
export const replyToTicket = mutation({
  args: { ticketId: v.id("supportTickets"), body: v.string() },
  returns: v.null(),
  handler: async (ctx, { ticketId, body }) => {
    const ticket = requireOpen(await ownTicket(ctx, ticketId));
    const recent = await ctx.db
      .query("supportTicketMessages")
      .withIndex("by_author_role_createdAt", (q) =>
        q
          .eq("authorId", ticket.userId)
          .eq("authorRole", "customer")
          .gte("createdAt", Date.now() - customerReplyWindow)
      )
      .take(customerReplyLimit);
    if (recent.length >= customerReplyLimit)
      throw new ConvexError(
        "You are replying too quickly. Please wait before trying again."
      );
    await addReply(ctx, ticket, ticket.userId, "customer", body);
    return null;
  },
});

/** Mark staff replies through the last one the customer has loaded. */
export const markTicketRead = mutation({
  args: { ticketId: v.id("supportTickets"), replyAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { ticketId, replyAt }) => {
    const ticket = await ownTicket(ctx, ticketId);
    if (!ticket) throw new ConvexError("Ticket not found.");
    if (
      Number.isFinite(replyAt) &&
      replyAt > (ticket.lastReadAt ?? 0) &&
      replyAt <= (ticket.lastReplyAt ?? 0)
    ) {
      await ctx.db.patch("supportTickets", ticketId, { lastReadAt: replyAt });
    }
    return null;
  },
});

/** Send an audited staff reply and a private notification. */
export const adminReply = mutation({
  args: { ticketId: v.id("supportTickets"), body: v.string() },
  returns: v.null(),
  handler: async (ctx, { ticketId, body }) => {
    const admin = await requireAdmin(ctx);
    const ticket = requireOpen(await ctx.db.get("supportTickets", ticketId));
    await addReply(
      ctx,
      ticket,
      resolveUserId(admin) ?? admin._id,
      "admin",
      body
    );
    await logAudit(ctx, {
      action: "REPLY_SUPPORT_TICKET",
      targetType: "supportTicket",
      targetId: ticketId,
    });
    const title = `AgriBid replied: ${ticket.subject}`;
    const link = `/support/tickets/${ticketId}`;
    const message = "Open My tickets to read the reply.";
    await notifyUser(ctx, {
      recipientId: ticket.userId,
      type: "support_reply",
      title,
      message,
      link,
    });
    const switches = await Promise.all([
      pushSwitchAllows(ctx, ticket.userId, "notificationsWatchedLots"),
      pushSwitchAllows(ctx, ticket.userId, "notificationsLotsWon"),
      pushSwitchAllows(ctx, ticket.userId, "notificationsSalesOpening"),
    ]);
    if (switches.some(Boolean)) {
      await pushToUser(ctx, ticket.userId, {
        title,
        body: message,
        url: link,
        tag: `support-${ticketId}`,
      });
    }
    return null;
  },
});

/** Close a ticket once and record the staff action. */
export const closeTicket = mutation({
  args: { ticketId: v.id("supportTickets") },
  returns: v.null(),
  handler: async (ctx, { ticketId }) => {
    const admin = await requireAdmin(ctx);
    const ticket = await ctx.db.get("supportTickets", ticketId);
    if (!ticket) throw new ConvexError("Ticket not found.");
    if (ticket.status !== "open") return null;
    const closedAt = Math.max(Date.now(), ticket.updatedAt);
    await ctx.db.patch("supportTickets", ticketId, {
      status: "closed",
      closedAt,
      updatedAt: closedAt,
      resolvedBy: resolveUserId(admin) ?? admin._id,
    });
    await updateCounter(ctx, "support", "open", -1);
    await updateCounter(ctx, "support", "resolved", 1);
    await logAudit(ctx, {
      action: "CLOSE_SUPPORT_TICKET",
      targetType: "supportTicket",
      targetId: ticketId,
    });
    return null;
  },
});
