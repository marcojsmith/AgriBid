import { v, ConvexError } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import type { Infer } from "convex/values";

import { internal } from "./_generated/api";
import {
  internalMutation,
  mutation,
  query,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server";
import {
  getAuthUser,
  getCallerRole,
  requireAuth,
  resolveUserId,
} from "./lib/auth";
import {
  BROADCAST_WINDOW,
  compareInboxRows,
  decodeInboxCursor,
  encodeInboxCursor,
  INBOX_PAGE_MAX,
  resolveInboxRow,
  streamHead,
  unreadBroadcastHead,
  unreadBroadcastWindow,
  UNREAD_CAP,
  type InboxStream,
} from "./lib/notificationInbox";
import {
  notificationCategoryValidator,
  notificationKindValidator,
  notificationSnapshotValidator,
  notificationTargetValidator,
  type NotificationCategory,
} from "./lib/notificationSpecs";
import type { Doc, Id } from "./_generated/dataModel";

/**
 * Fetches read receipt counts for multiple notifications in parallel using indexed queries.
 *
 * In Convex, each indexed query is a distinct DB operation. This helper consolidates
 * the parallel Promise.all pattern into a single, reusable function with O(1) Map lookup
 * for callers. This is the recommended pattern for Convex -- there is no native "batch
 * get by multiple IDs" operation.
 *
 * @param ctx - Convex Query context used to access the database
 * @param notificationIds - Array of notification IDs to fetch read counts for
 * @returns Map of notification ID to read receipt count
 */
export async function batchFetchReadCounts(
  ctx: QueryCtx,
  notificationIds: Id<"notifications">[]
): Promise<Map<Id<"notifications">, number>> {
  if (notificationIds.length === 0) return new Map();

  const results = await Promise.all(
    notificationIds.map(async (id) => ({
      id,
      count: await ctx.db
        .query("readReceipts")
        .withIndex("by_notification", (q) => q.eq("notificationId", id))
        .collect()
        .then((r) => r.length),
    }))
  );

  return new Map<Id<"notifications">, number>(
    results.map(({ id, count }): [Id<"notifications">, number] => [id, count])
  );
}

/**
 * The fields the admin announcement list returns. Rows written by `notify`
 * carry more (kind, category, target, snapshot, eventKey); those stay private
 * to the inbox so these validators keep passing.
 *
 * @param row - A notification row, with `isRead` resolved for this viewer
 * @returns The legacy notification shape
 */
export function toLegacyNotification(row: Doc<"notifications">) {
  return {
    _id: row._id,
    _creationTime: row._creationTime,
    recipientId: row.recipientId,
    type: row.type,
    title: row.title,
    message: row.message,
    isRead: row.isRead,
    createdAt: row.createdAt,
    link: row.link,
  };
}

const notificationType = v.union(
  v.literal("info"),
  v.literal("success"),
  v.literal("warning"),
  v.literal("error"),
  v.literal("support_reply")
);

/**
 * Handler for marking a notification as read.
 * @param ctx - Mutation context
 * @param args - Arguments including the notification ID
 * @param args.notificationId - The ID of the notification to mark as read
 * @returns Promise<null>
 */
export const markAsReadHandler = async (
  ctx: MutationCtx,
  args: { notificationId: Id<"notifications"> }
) => {
  const authUser = await requireAuth(ctx);
  const userId = resolveUserId(authUser);
  if (!userId) throw new Error("Unable to determine user ID");

  const notification = await ctx.db.get("notifications", args.notificationId);
  if (!notification) throw new ConvexError("Notification not found");

  if (notification.recipientId === "all") {
    // For broadcast, insert a read receipt if it doesn't exist
    const existing = await ctx.db
      .query("readReceipts")
      .withIndex("by_user_notification", (q) =>
        q.eq("userId", userId).eq("notificationId", args.notificationId)
      )
      .unique();

    if (!existing) {
      await ctx.db.insert("readReceipts", {
        userId,
        notificationId: args.notificationId,
        readAt: Date.now(),
      });
    }
  } else {
    if (notification.recipientId !== userId) {
      throw new ConvexError(
        "Unauthorized: This notification does not belong to you"
      );
    }
    await ctx.db.patch("notifications", args.notificationId, { isRead: true });
  }

  return null;
};

export const markAsRead = mutation({
  args: { notificationId: v.id("notifications") },
  returns: v.null(),
  handler: markAsReadHandler,
});

/** Personal rows marked read per call; a larger backlog continues on a schedule. */
const MARK_ALL_BATCH = 1000;

/**
 * Marks one batch of the user's unread rows read, and the latest broadcasts
 * read by receipt, all as of `asOf`. Rows that arrive after `asOf` are left
 * unread.
 *
 * @param ctx - Mutation context
 * @param userId - The reader
 * @param asOf - Only rows created at or before this time are affected
 * @returns Whether more unread rows remain beyond this batch
 */
async function markReadBatch(
  ctx: MutationCtx,
  userId: string,
  asOf: number
): Promise<boolean> {
  const unread = await ctx.db
    .query("notifications")
    .withIndex("by_recipient_isRead_createdAt", (q) =>
      q.eq("recipientId", userId).eq("isRead", false).lte("createdAt", asOf)
    )
    .take(MARK_ALL_BATCH + 1);
  for (const row of unread.slice(0, MARK_ALL_BATCH)) {
    await ctx.db.patch("notifications", row._id, { isRead: true });
  }

  const broadcasts = await ctx.db
    .query("notifications")
    .withIndex("by_recipient_createdAt", (q) =>
      q.eq("recipientId", "all").lte("createdAt", asOf)
    )
    .order("desc")
    .take(BROADCAST_WINDOW);
  const now = Date.now();
  for (const broadcast of broadcasts) {
    const receipt = await ctx.db
      .query("readReceipts")
      .withIndex("by_user_notification", (q) =>
        q.eq("userId", userId).eq("notificationId", broadcast._id)
      )
      .unique();
    if (!receipt) {
      await ctx.db.insert("readReceipts", {
        userId,
        notificationId: broadcast._id,
        readAt: now,
      });
    }
  }
  return unread.length > MARK_ALL_BATCH;
}

/**
 * Handler for marking everything read. Covers every row that exists when it
 * runs: one bounded batch now, and a scheduled continuation for any backlog,
 * so a large inbox never breaks a single mutation.
 *
 * @param ctx - Mutation context
 * @returns Promise<null>
 */
export const markAllReadHandler = async (ctx: MutationCtx) => {
  const authUser = await requireAuth(ctx);
  const userId = resolveUserId(authUser);
  if (!userId) throw new Error("Unable to determine user ID");

  const asOf = Date.now();
  if (await markReadBatch(ctx, userId, asOf)) {
    await ctx.scheduler.runAfter(
      0,
      internal.notifications.markAllReadContinue,
      {
        userId,
        asOf,
      }
    );
  }
  return null;
};

export const markAllRead = mutation({
  args: {},
  returns: v.null(),
  handler: markAllReadHandler,
});

/** Internal: continues a `markAllRead` whose backlog outgrew one batch. */
export const markAllReadContinue = internalMutation({
  args: { userId: v.string(), asOf: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (await markReadBatch(ctx, args.userId, args.asOf)) {
      await ctx.scheduler.runAfter(
        0,
        internal.notifications.markAllReadContinue,
        args
      );
    }
    return null;
  },
});

/**
 * Counts the caller's unread broadcasts (the latest {@link BROADCAST_WINDOW}
 * with no receipt).
 *
 * @param ctx - Query context
 * @param userId - The viewer
 * @returns The number of unread broadcasts in the window
 */
async function countUnreadBroadcasts(
  ctx: QueryCtx,
  userId: string
): Promise<number> {
  return (await unreadBroadcastWindow(ctx, userId)).length;
}

/**
 * The caller's unread count for the bell: personal unread rows plus the
 * latest broadcasts they have no receipt for. Bounded: it reads at most
 * {@link UNREAD_CAP} + 1 personal rows and {@link BROADCAST_WINDOW} broadcasts,
 * and reports `capped` past {@link UNREAD_CAP}.
 *
 * @param ctx - Query context
 * @returns The count (at most UNREAD_CAP) and whether it is capped
 */
export const getUnreadCountHandler = async (ctx: QueryCtx) => {
  const authUser = await getAuthUser(ctx);
  const userId = authUser ? resolveUserId(authUser) : null;
  if (!userId) return { count: 0, capped: false };

  const personal = await ctx.db
    .query("notifications")
    .withIndex("by_recipient", (q) =>
      q.eq("recipientId", userId).eq("isRead", false)
    )
    .take(UNREAD_CAP + 1);
  const unreadBroadcasts = await countUnreadBroadcasts(ctx, userId);
  const total = personal.length + unreadBroadcasts;
  return { count: Math.min(total, UNREAD_CAP), capped: total > UNREAD_CAP };
};

export const getUnreadCount = query({
  args: {},
  returns: v.object({ count: v.number(), capped: v.boolean() }),
  handler: getUnreadCountHandler,
});

/** One inbox chip's unread count, capped at {@link UNREAD_CAP}. */
const unreadChipValidator = v.object({
  count: v.number(),
  capped: v.boolean(),
});

/** The unread count of every inbox chip. */
const unreadCountsValidator = v.object({
  all: unreadChipValidator,
  bids: unreadChipValidator,
  selling: unreadChipValidator,
  account: unreadChipValidator,
  admin: unreadChipValidator,
});

/**
 * One chip's count and cap flag: the tally, capped at {@link UNREAD_CAP}.
 *
 * @param total - The unread rows the chip's read found
 * @returns The chip's count and whether it passes the cap
 */
function chipOf(total: number): { count: number; capped: boolean } {
  return {
    count: Math.min(total, UNREAD_CAP),
    capped: total > UNREAD_CAP,
  };
}

/**
 * The unread rows of one category, read through that category's own index so
 * a full category never hides a newer one behind older rows. Reads at most
 * {@link UNREAD_CAP} + 1 rows.
 *
 * @param ctx - Query context
 * @param userId - The viewer
 * @param category - The category to count
 * @returns The unread rows found
 */
async function unreadInCategory(
  ctx: QueryCtx,
  userId: string,
  category: NotificationCategory
): Promise<Doc<"notifications">[]> {
  return await ctx.db
    .query("notifications")
    .withIndex("by_recipientId_and_category_and_isRead_and_createdAt", (q) =>
      q.eq("recipientId", userId).eq("category", category).eq("isRead", false)
    )
    .take(UNREAD_CAP + 1);
}

/**
 * The unread count of each inbox chip. Every chip reads a bounded window: All
 * reads at most {@link UNREAD_CAP} + 1 unread personal rows, each category reads
 * its own unread rows the same way, and broadcasts come from the latest
 * {@link BROADCAST_WINDOW}. Broadcasts count under All and Account, as the inbox
 * lists them there. The admin chip is for admins only. A chip whose count
 * passes the cap reports `capped`, and its count is the cap.
 *
 * @param ctx - Query context
 * @returns The count and cap flag for each chip
 */
export const getUnreadCountsByCategoryHandler = async (ctx: QueryCtx) => {
  const empty = { count: 0, capped: false };
  const authUser = await getAuthUser(ctx);
  const userId = authUser ? resolveUserId(authUser) : null;
  if (!userId) {
    return {
      all: empty,
      bids: empty,
      selling: empty,
      account: empty,
      admin: empty,
    };
  }
  const isAdmin = (await getCallerRole(ctx)) === "admin";

  const unreadPersonal = await ctx.db
    .query("notifications")
    .withIndex("by_recipient", (q) =>
      q.eq("recipientId", userId).eq("isRead", false)
    )
    .take(UNREAD_CAP + 1);
  const unreadBroadcasts = await countUnreadBroadcasts(ctx, userId);
  const [bids, selling, account, admin] = await Promise.all([
    unreadInCategory(ctx, userId, "bids"),
    unreadInCategory(ctx, userId, "selling"),
    unreadInCategory(ctx, userId, "account"),
    isAdmin ? unreadInCategory(ctx, userId, "admin") : Promise.resolve([]),
  ]);

  return {
    all: chipOf(unreadPersonal.length + unreadBroadcasts),
    bids: chipOf(bids.length),
    selling: chipOf(selling.length),
    account: chipOf(account.length + unreadBroadcasts),
    admin: isAdmin ? chipOf(admin.length) : empty,
  };
};

export const getUnreadCountsByCategory = query({
  args: {},
  returns: unreadCountsValidator,
  handler: getUnreadCountsByCategoryHandler,
});

/** The inbox filters. */
const inboxFilterValidator = v.union(
  v.literal("all"),
  v.literal("bids"),
  v.literal("selling"),
  v.literal("account"),
  v.literal("admin")
);

/** One inbox row: the stored notice plus what its target resolves to now. */
const inboxRowValidator = v.object({
  _id: v.id("notifications"),
  _creationTime: v.number(),
  recipientId: v.string(),
  type: notificationType,
  title: v.string(),
  message: v.string(),
  link: v.optional(v.string()),
  isRead: v.boolean(),
  createdAt: v.number(),
  kind: v.optional(notificationKindValidator),
  category: v.optional(notificationCategoryValidator),
  target: v.optional(notificationTargetValidator),
  snapshot: v.optional(notificationSnapshotValidator),
  resolution: v.union(
    v.literal("current"),
    v.literal("removed"),
    v.literal("withdrawn"),
    v.literal("none")
  ),
  card: v.optional(
    v.object({
      title: v.optional(v.string()),
      thumbnailUrl: v.optional(v.string()),
    })
  ),
  action: v.optional(v.object({ label: v.string(), href: v.string() })),
  pinnedUntilPaid: v.optional(v.boolean()),
});

/**
 * Handler for one page of the inbox, filtered on the server. `all` is every
 * row (plus the broadcasts); a category is that category's rows; `admin` is
 * the admin task feed and is empty for anyone who is not an admin. Pages
 * continue by `(createdAt, _id)`, so rows that share a timestamp are never
 * skipped or repeated.
 *
 * With `unreadOnly`, the page holds only unread rows (the new-only view), read
 * through the unread indexes, so the view is complete however far down the
 * inbox its rows are.
 *
 * @param ctx - Query context
 * @param args - The filter and pagination options
 * @param args.filter - Which rows to list
 * @param args.unreadOnly - Only the unread rows
 * @param args.paginationOpts - Page size and the cursor from the last page
 * @returns The page, whether it is the last one, and the next cursor
 */
export const listInboxHandler = async (
  ctx: QueryCtx,
  args: {
    filter: "all" | "bids" | "selling" | "account" | "admin";
    unreadOnly?: boolean;
    paginationOpts: Infer<typeof paginationOptsValidator>;
  }
): Promise<{
  page: Infer<typeof inboxRowValidator>[];
  isDone: boolean;
  continueCursor: string;
}> => {
  const empty = { page: [], isDone: true, continueCursor: "" };
  const authUser = await getAuthUser(ctx);
  const userId = authUser ? resolveUserId(authUser) : null;
  if (!userId) return empty;
  const isAdmin = (await getCallerRole(ctx)) === "admin";
  if (args.filter === "admin" && !isAdmin) return empty;

  const numItems = Math.min(
    INBOX_PAGE_MAX,
    Math.max(1, Math.floor(args.paginationOpts.numItems))
  );
  const cursor = decodeInboxCursor(args.paginationOpts.cursor);
  const unread = args.unreadOnly === true;
  const personalStream: InboxStream =
    args.filter === "all"
      ? { recipientId: userId, unread }
      : { recipientId: userId, category: args.filter, unread };
  const withBroadcasts = args.filter === "all" || args.filter === "account";

  const personal = await streamHead(ctx, personalStream, cursor, numItems + 1);
  let broadcasts: Doc<"notifications">[] = [];
  if (withBroadcasts) {
    broadcasts = unread
      ? await unreadBroadcastHead(ctx, userId, cursor, numItems + 1)
      : await streamHead(ctx, { recipientId: "all" }, cursor, numItems + 1);
  }
  const merged = [...personal, ...broadcasts].sort(compareInboxRows);
  const pageRows = merged.slice(0, numItems);
  const hasMore = merged.length > numItems;

  const page = [];
  for (const row of pageRows) {
    const isRead =
      row.recipientId === "all"
        ? (await ctx.db
            .query("readReceipts")
            .withIndex("by_user_notification", (q) =>
              q.eq("userId", userId).eq("notificationId", row._id)
            )
            .unique()) !== null
        : row.isRead;
    const { hideLink, link, ...resolved } = await resolveInboxRow(ctx, row, {
      userId,
      isAdmin,
    });
    const withdrawn = resolved.resolution === "withdrawn";
    page.push({
      _id: row._id,
      _creationTime: row._creationTime,
      recipientId: row.recipientId,
      type: withdrawn ? ("info" as const) : row.type,
      title: withdrawn ? "Notice unavailable" : row.title,
      message: withdrawn ? "This notice is no longer available." : row.message,
      link: withdrawn || hideLink ? undefined : (link ?? row.link),
      isRead,
      createdAt: row.createdAt,
      kind: withdrawn ? undefined : row.kind,
      category: row.category,
      target: withdrawn ? undefined : row.target,
      snapshot: withdrawn ? undefined : row.snapshot,
      ...resolved,
    });
  }
  return {
    page,
    isDone: !hasMore,
    continueCursor:
      pageRows.length > 0
        ? encodeInboxCursor({
            createdAt: pageRows[pageRows.length - 1].createdAt,
            id: pageRows[pageRows.length - 1]._id,
          })
        : "",
  };
};

export const listInbox = query({
  args: {
    filter: inboxFilterValidator,
    /** Only the unread rows: the bell-style "new" view. */
    unreadOnly: v.optional(v.boolean()),
    // The pagination hook also sends `id` and `endCursor`; the handler reads
    // only `numItems` and `cursor`.
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(inboxRowValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: listInboxHandler,
});
