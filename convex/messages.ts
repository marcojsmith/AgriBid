// app/convex/messages.ts
import { v, ConvexError } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import type { PaginationOptions } from "convex/server";

import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getAuthenticatedUserId } from "./lib/auth";
import { parseOffsetCursor } from "./lib/pagination";
import type { Doc, Id } from "./_generated/dataModel";

/**
 * Upper bound on how many conversations are fetched per index (buyer side and
 * seller side) when building the caller's conversation list. A single Convex
 * query cannot span two indexes, so both sides are fetched, merged and sorted
 * in JS instead of using true cross-index cursor pagination.
 */
const MAX_CONVERSATIONS_FETCHED_PER_SIDE = 100;

/**
 * Shared guard: ensures the conversation exists and the caller participates in
 * it (as buyer or seller).
 *
 * @param ctx - Query or Mutation context used to load the conversation
 * @param conversationId - The conversation to load
 * @param callerId - The authenticated caller's user ID
 * @returns The conversation document
 * @throws ConvexError("Conversation not found") when it does not exist
 * @throws ConvexError("You are not a participant in this conversation") when the caller is not the buyer or seller
 */
async function requireParticipant(
  ctx: QueryCtx | MutationCtx,
  conversationId: Id<"conversations">,
  callerId: string
): Promise<Doc<"conversations">> {
  const conversation = await ctx.db.get("conversations", conversationId);
  if (!conversation) {
    throw new ConvexError("Conversation not found");
  }
  if (conversation.buyerId !== callerId && conversation.sellerId !== callerId) {
    throw new ConvexError("You are not a participant in this conversation");
  }
  return conversation;
}

const retired =
  "Buyer–seller Messages have retired. Go to Help to contact AgriBid.";

function refuseMessage(): never {
  throw new ConvexError(retired);
}

/** Compatibility endpoint for clients with the old Messages screen. */
export const startConversation = mutation({
  args: {
    recipientId: v.string(),
    initialMessage: v.string(),
    lotId: v.optional(v.id("lots")),
  },
  returns: v.id("conversations"),
  handler: refuseMessage,
});

/** Compatibility endpoint for clients with the old Messages screen. */
export const sendMessage = mutation({
  args: { conversationId: v.id("conversations"), content: v.string() },
  returns: v.object({ success: v.boolean() }),
  handler: refuseMessage,
});

/**
 * Handler for listing the caller's conversations (as buyer or seller),
 * most recently active first. Each entry includes the other participant's
 * id/name, a preview of the last message, and the caller's unread count.
 *
 * A single Convex query cannot span two indexes, so — following the merged
 * list + offset-cursor convention already used for notifications in
 * `convex/notifications.ts` — the buyer-side and seller-side lists are fetched
 * independently (capped per side), merged, sorted in JS, and paginated with an
 * offset cursor. Only the conversations on the requested page are enriched
 * with profile/preview/unread-count lookups.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @param args.paginationOpts - Pagination options
 * @returns Paginated-shaped result containing the caller's conversations
 */
export const getConversationsHandler = async (
  ctx: QueryCtx,
  args: { paginationOpts: PaginationOptions }
) => {
  const callerId = await getAuthenticatedUserId(ctx);

  const [buyerSide, sellerSide] = await Promise.all([
    ctx.db
      .query("conversations")
      .withIndex("by_buyer", (q) => q.eq("buyerId", callerId))
      .order("desc")
      .take(MAX_CONVERSATIONS_FETCHED_PER_SIDE),
    ctx.db
      .query("conversations")
      .withIndex("by_seller", (q) => q.eq("sellerId", callerId))
      .order("desc")
      .take(MAX_CONVERSATIONS_FETCHED_PER_SIDE),
  ]);

  const sorted = [...buyerSide, ...sellerSide].sort(
    (a, b) => b.lastMessageAt - a.lastMessageAt
  );

  const startIndex = parseOffsetCursor(args.paginationOpts.cursor);
  const end = startIndex + args.paginationOpts.numItems;
  const isDone = end >= sorted.length;
  const continueCursor = isDone ? "" : String(end);

  const page = await Promise.all(
    sorted.slice(startIndex, end).map(async (conversation) => {
      const otherParticipantId =
        conversation.buyerId === callerId
          ? conversation.sellerId
          : conversation.buyerId;

      const [profile, lastMessage, unread] = await Promise.all([
        ctx.db
          .query("profiles")
          .withIndex("by_userId", (q) => q.eq("userId", otherParticipantId))
          .unique(),
        ctx.db
          .query("messages")
          .withIndex("by_conversation", (q) =>
            q.eq("conversationId", conversation._id)
          )
          .order("desc")
          .first(),
        ctx.db
          .query("messages")
          .withIndex("by_conversation_read", (q) =>
            q.eq("conversationId", conversation._id).eq("isRead", false)
          )
          .take(100),
      ]);

      return {
        _id: conversation._id,
        _creationTime: conversation._creationTime,
        buyerId: conversation.buyerId,
        sellerId: conversation.sellerId,
        lotId: conversation.lotId,
        lastMessageAt: conversation.lastMessageAt,
        createdAt: conversation.createdAt,
        otherParticipantId,
        otherParticipantName: profile?.name,
        lastMessagePreview: lastMessage?.content,
        unreadCount: unread.filter((message) => message.senderId !== callerId)
          .length,
      };
    })
  );

  return {
    page,
    isDone,
    continueCursor,
  };
};

/**
 * Query: Get the caller's conversations (as buyer or seller), with the other
 * participant's name, last-message preview and unread count attached.
 * Args: paginationOpts
 */
export const getConversations = query({
  args: {
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(
      v.object({
        _id: v.id("conversations"),
        _creationTime: v.number(),
        buyerId: v.string(),
        sellerId: v.string(),
        lotId: v.optional(v.id("lots")),
        lastMessageAt: v.number(),
        createdAt: v.number(),
        otherParticipantId: v.string(),
        otherParticipantName: v.optional(v.string()),
        lastMessagePreview: v.optional(v.string()),
        unreadCount: v.number(),
      })
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: getConversationsHandler,
});

/**
 * Handler for counting how many of the caller's conversations (as buyer or
 * seller) contain at least one unread message from the other participant.
 *
 * A single Convex query cannot span two indexes, so — mirroring
 * `getConversationsHandler` — the buyer-side and seller-side lists are fetched
 * independently (capped per side, newest first) and merged. Each conversation's
 * unread messages come from the `by_conversation_read` index; only messages
 * sent by the other participant count, because the caller's own sent messages
 * stay `isRead: false` until the recipient reads them.
 *
 * @param ctx - Convex Query context
 * @returns The number of conversations with at least one unread message
 */
export const getUnreadConversationCountHandler = async (
  ctx: QueryCtx
): Promise<number> => {
  const callerId = await getAuthenticatedUserId(ctx);

  const [buyerSide, sellerSide] = await Promise.all([
    ctx.db
      .query("conversations")
      .withIndex("by_buyer", (q) => q.eq("buyerId", callerId))
      .order("desc")
      .take(MAX_CONVERSATIONS_FETCHED_PER_SIDE),
    ctx.db
      .query("conversations")
      .withIndex("by_seller", (q) => q.eq("sellerId", callerId))
      .order("desc")
      .take(MAX_CONVERSATIONS_FETCHED_PER_SIDE),
  ]);

  const conversations = [...buyerSide, ...sellerSide];

  const hasUnread = await Promise.all(
    conversations.map(async (conversation) => {
      const unread = await ctx.db
        .query("messages")
        .withIndex("by_conversation_read", (q) =>
          q.eq("conversationId", conversation._id).eq("isRead", false)
        )
        .take(100);
      return unread.some((message) => message.senderId !== callerId);
    })
  );

  return hasUnread.reduce((count, has) => (has ? count + 1 : count), 0);
};

/**
 * Query: Count the caller's conversations (as buyer or seller) that have at
 * least one unread message from the other participant. Args: none
 */
export const getUnreadConversationCount = query({
  args: {},
  returns: v.number(),
  handler: getUnreadConversationCountHandler,
});

/**
 * Handler for a paginated page of messages in a conversation the caller
 * participates in, newest first (matching getSellerReviews). Each message
 * carries an `isMine` flag so the client can align sent vs received messages.
 *
 * @param ctx - Convex Query context
 * @param args - Query arguments
 * @param args.conversationId - The conversation to fetch messages for
 * @param args.paginationOpts - Pagination options
 * @returns Paginated messages, newest first
 */
export const getMessagesHandler = async (
  ctx: QueryCtx,
  args: {
    conversationId: Id<"conversations">;
    paginationOpts: PaginationOptions;
  }
) => {
  const callerId = await getAuthenticatedUserId(ctx);

  await requireParticipant(ctx, args.conversationId, callerId);

  const results = await ctx.db
    .query("messages")
    .withIndex("by_conversation", (q) =>
      q.eq("conversationId", args.conversationId)
    )
    .order("desc")
    .paginate(args.paginationOpts);

  const page = results.page.map((message) => ({
    _id: message._id,
    _creationTime: message._creationTime,
    conversationId: message.conversationId,
    senderId: message.senderId,
    content: message.content,
    isRead: message.isRead,
    createdAt: message.createdAt,
    isMine: message.senderId === callerId,
  }));

  return {
    page,
    isDone: results.isDone,
    continueCursor: results.continueCursor,
  };
};

/**
 * Query: Get a paginated page of messages in a conversation (newest first).
 * Only participants may read a conversation's messages.
 * Args: conversationId, paginationOpts
 */
export const getMessages = query({
  args: {
    conversationId: v.id("conversations"),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(
      v.object({
        _id: v.id("messages"),
        _creationTime: v.number(),
        conversationId: v.id("conversations"),
        senderId: v.string(),
        content: v.string(),
        isRead: v.boolean(),
        createdAt: v.number(),
        isMine: v.boolean(),
      })
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: getMessagesHandler,
});

/**
 * Handler for marking all of the other participant's unread messages in a
 * conversation as read.
 *
 * @param ctx - Mutation context
 * @param args - Arguments for marking messages read
 * @param args.conversationId - The conversation to mark as read
 * @returns Object with success boolean and the number of messages marked
 */
export const markReadHandler = async (
  ctx: MutationCtx,
  args: { conversationId: Id<"conversations"> }
): Promise<{ success: boolean; markedCount: number }> => {
  const callerId = await getAuthenticatedUserId(ctx);

  await requireParticipant(ctx, args.conversationId, callerId);

  const unreadMessages = await ctx.db
    .query("messages")
    .withIndex("by_conversation_read", (q) =>
      q.eq("conversationId", args.conversationId).eq("isRead", false)
    )
    .take(100);

  const toMark = unreadMessages.filter(
    (message) => message.senderId !== callerId
  );

  for (const message of toMark) {
    await ctx.db.patch("messages", message._id, { isRead: true });
  }

  return { success: true, markedCount: toMark.length };
};

/**
 * Mutation: Mark all of the other participant's unread messages in a
 * conversation as read. Only participants may mark a conversation read.
 * Args: conversationId
 */
export const markRead = mutation({
  args: {
    conversationId: v.id("conversations"),
  },
  returns: v.object({ success: v.boolean(), markedCount: v.number() }),
  handler: markReadHandler,
});
