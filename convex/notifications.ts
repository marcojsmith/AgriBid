import { v, ConvexError } from "convex/values";
import { paginationOptsValidator } from "convex/server";

import {
  mutation,
  query,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server";
import { getAuthUser, requireAuth, resolveUserId } from "./lib/auth";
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
 * Augments a list of announcement notifications with a per-user `isRead` flag.
 *
 * @param ctx - Convex Query context used to access the database for read receipts
 * @param userId - ID of the user whose read status will be applied
 * @param announcements - Announcement notification documents to enrich
 * @returns The provided announcements where each item includes `isRead`: `true` if the user has a read receipt for that notification, `false` otherwise
 */
async function getAnnouncementsWithReadStatus(
  ctx: QueryCtx,
  userId: string,
  announcements: Doc<"notifications">[]
) {
  if (announcements.length === 0) return [];

  const announcementIds = announcements.map((a) => a._id);

  const userReceipts = await ctx.db
    .query("readReceipts")
    .withIndex("by_user_notification", (q) => q.eq("userId", userId))
    .collect();

  const readNotificationIds = new Set(
    userReceipts
      .filter((r) => announcementIds.includes(r.notificationId))
      .map((r) => r.notificationId)
  );

  return announcements.map((a) => ({
    ...a,
    isRead: readNotificationIds.has(a._id),
  }));
}

const notificationType = v.union(
  v.literal("info"),
  v.literal("success"),
  v.literal("warning"),
  v.literal("error"),
  v.literal("support_reply")
);

interface StreamCursor {
  createdAt: number;
  _id: Id<"notifications">;
}

interface CompoundCursor {
  personal: StreamCursor | null;
  announcements: StreamCursor | null;
}

function encodeCursor(cursor: CompoundCursor | null): string {
  if (!cursor) return "";
  return Buffer.from(JSON.stringify(cursor)).toString("base64");
}

function decodeCursor(
  cursor: string | null | undefined
): CompoundCursor | null {
  if (!cursor) return null;
  try {
    const decoded = Buffer.from(cursor, "base64").toString("utf8");
    const parsed: unknown = JSON.parse(decoded);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "personal" in parsed &&
      "announcements" in parsed
    ) {
      return parsed as CompoundCursor;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Handler for getting the current user's notifications with pagination.
 * Uses compound cursor pagination to merge personal and announcement streams.
 * @param ctx - Query context
 * @param args - Arguments including pagination options
 * @param args.paginationOpts - Pagination options for cursor-based pagination
 * @param args.paginationOpts.numItems - Number of items per page
 * @param args.paginationOpts.cursor - Cursor for the next page
 * @returns Paginated result with notifications page and pagination metadata
 */
export const getMyNotificationsHandler = async (
  ctx: QueryCtx,
  args: { paginationOpts?: { numItems: number; cursor?: string | null } }
) => {
  try {
    const authUser = await getAuthUser(ctx);
    if (!authUser) {
      return {
        page: [],
        isDone: true,
        continueCursor: "",
        totalCount: 0,
        pageStatus: null,
        splitCursor: null,
      };
    }
    const userId = authUser.userId ?? authUser._id;

    const numItems = args.paginationOpts?.numItems ?? 20;
    const rawCursor = args.paginationOpts?.cursor ?? null;
    const compoundCursor = decodeCursor(rawCursor);

    const personalQuery = ctx.db
      .query("notifications")
      .withIndex("by_recipient_createdAt", (q) => {
        const eqQuery = q.eq("recipientId", userId);
        if (compoundCursor?.personal) {
          return eqQuery.lt("createdAt", compoundCursor.personal.createdAt);
        }
        return eqQuery;
      })
      .order("desc");

    const announcementsQuery = ctx.db
      .query("notifications")
      .withIndex("by_recipient_createdAt", (q) => {
        const eqQuery = q.eq("recipientId", "all");
        if (compoundCursor?.announcements) {
          return eqQuery.lt(
            "createdAt",
            compoundCursor.announcements.createdAt
          );
        }
        return eqQuery;
      })
      .order("desc");

    const fetchLimit = numItems + 1;

    const personal = await personalQuery.take(fetchLimit);
    const announcements = await announcementsQuery.take(fetchLimit);

    const enrichedAnnouncements = await getAnnouncementsWithReadStatus(
      ctx,
      userId,
      announcements
    );

    const personalWithType = personal.map((n) => ({
      ...n,
      isRead: n.isRead ?? false,
    }));

    const merged = [...personalWithType, ...enrichedAnnouncements];
    const sorted = merged.sort((a, b) => {
      if (b.createdAt !== a.createdAt) {
        return b.createdAt - a.createdAt;
      }
      return b._id.localeCompare(a._id);
    });

    const page = sorted.slice(0, numItems);
    const hasMore = sorted.length > numItems;

    let nextPersonalCursor = compoundCursor?.personal ?? null;
    let nextAnnouncementsCursor = compoundCursor?.announcements ?? null;

    if (page.length > 0) {
      const personalItems = page.filter((n) => n.recipientId !== "all");
      const announcementItems = page.filter((n) => n.recipientId === "all");

      if (personalItems.length > 0) {
        const lastPersonal = personalItems[personalItems.length - 1];
        nextPersonalCursor = {
          createdAt: lastPersonal.createdAt,
          _id: lastPersonal._id,
        };
      }

      if (announcementItems.length > 0) {
        const lastAnnouncement =
          announcementItems[announcementItems.length - 1];
        nextAnnouncementsCursor = {
          createdAt: lastAnnouncement.createdAt,
          _id: lastAnnouncement._id,
        };
      }
    }

    const isDone =
      !hasMore &&
      personal.length <= numItems &&
      announcements.length <= numItems;
    const continueCursor = isDone
      ? ""
      : encodeCursor({
          personal: nextPersonalCursor,
          announcements: nextAnnouncementsCursor,
        });

    return {
      page,
      isDone,
      continueCursor,
      totalCount: page.length,
      pageStatus: null,
      splitCursor: null,
    };
  } catch (err) {
    if (!(err instanceof Error && err.message.includes("Unauthenticated"))) {
      console.error("getMyNotifications failure:", err);
    }
    return {
      page: [],
      isDone: true,
      continueCursor: "",
      totalCount: 0,
      pageStatus: null,
      splitCursor: null,
    };
  }
};

export const getMyNotifications = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(
      v.object({
        _id: v.id("notifications"),
        _creationTime: v.number(),
        recipientId: v.string(),
        type: notificationType,
        title: v.string(),
        message: v.string(),
        isRead: v.boolean(),
        createdAt: v.number(),
        link: v.optional(v.string()),
      })
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
    totalCount: v.number(),
    pageStatus: v.null(),
    splitCursor: v.null(),
  }),
  handler: getMyNotificationsHandler,
});

/**
 * Handler for getting the notification archive.
 * @param ctx - Query context
 * @param args - Arguments including optional limit
 * @param args.limit - Maximum number of notifications to return (capped at 100)
 * @returns Promise<Notification[]>
 */
export const getNotificationArchiveHandler = async (
  ctx: QueryCtx,
  args: { limit?: number }
) => {
  try {
    const authUser = await getAuthUser(ctx);
    if (!authUser) return [];
    const userId = authUser.userId ?? authUser._id;

    // Normalize and cap limit: default to 50, max 100
    const MAX_LIMIT = 100;
    const cappedLimit = Math.min(MAX_LIMIT, Math.max(0, args.limit ?? 50));

    const personal = await ctx.db
      .query("notifications")
      .withIndex("by_recipient_createdAt", (q) => q.eq("recipientId", userId))
      .order("desc")
      .take(cappedLimit);

    const announcements = await ctx.db
      .query("notifications")
      .withIndex("by_recipient_createdAt", (q) => q.eq("recipientId", "all"))
      .order("desc")
      .take(cappedLimit);

    const enrichedAnnouncements = await getAnnouncementsWithReadStatus(
      ctx,
      userId,
      announcements
    );

    const merged = [...personal, ...enrichedAnnouncements];

    return merged
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, cappedLimit);
  } catch (err) {
    if (!(err instanceof Error && err.message.includes("Unauthenticated"))) {
      console.error("getNotificationArchive failure:", err);
    }
    return [];
  }
};

export const getNotificationArchive = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      _id: v.id("notifications"),
      _creationTime: v.number(),
      recipientId: v.string(),
      type: notificationType,
      title: v.string(),
      message: v.string(),
      isRead: v.boolean(),
      createdAt: v.number(),
      link: v.optional(v.string()),
    })
  ),
  handler: getNotificationArchiveHandler,
});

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

/**
 * Handler for marking all notifications as read.
 * @param ctx - Mutation context
 * @returns Promise<null>
 */
export const markAllReadHandler = async (ctx: MutationCtx) => {
  const authUser = await requireAuth(ctx);
  const userId = resolveUserId(authUser);
  if (!userId) throw new Error("Unable to determine user ID");

  // Helper for chunking arrays
  const chunk = <T>(arr: T[], size: number): T[][] => {
    const chunks = [];
    for (let i = 0; i < arr.length; i += size) {
      chunks.push(arr.slice(i, i + size));
    }
    return chunks;
  };

  const BATCH_SIZE = 50;

  // Mark personal notifications as read in batches
  const unreadPersonal = await ctx.db
    .query("notifications")
    .withIndex("by_recipient", (q) =>
      q.eq("recipientId", userId).eq("isRead", false)
    )
    .take(500); // Safety cap for total processed

  const personalChunks = chunk(unreadPersonal, BATCH_SIZE);
  for (const batch of personalChunks) {
    await Promise.all(
      batch.map((notification: Doc<"notifications">) =>
        ctx.db.patch("notifications", notification._id, { isRead: true })
      )
    );
  }

  // Mark all currently visible announcements as read via receipts in batches
  const announcements = await ctx.db
    .query("notifications")
    .withIndex("by_recipient_createdAt", (q) => q.eq("recipientId", "all"))
    .order("desc")
    .take(100); // Only process latest 100 announcements

  if (announcements.length > 0) {
    const announcementIds = announcements.map((a) => a._id);

    const userReceipts = await ctx.db
      .query("readReceipts")
      .withIndex("by_user_notification", (q) => q.eq("userId", userId))
      .collect();

    const existingNotificationIds = new Set(
      userReceipts
        .filter((r) => announcementIds.includes(r.notificationId))
        .map((r) => r.notificationId)
    );
    const now = Date.now();

    const newReceipts = announcements.filter(
      (announcement: Doc<"notifications">) =>
        !existingNotificationIds.has(announcement._id)
    );

    const receiptChunks = chunk(newReceipts, BATCH_SIZE);
    for (const batch of receiptChunks) {
      await Promise.all(
        batch.map((announcement: Doc<"notifications">) =>
          ctx.db.insert("readReceipts", {
            userId,
            notificationId: announcement._id,
            readAt: now,
          })
        )
      );
    }
  }

  return null;
};

export const markAllRead = mutation({
  args: {},
  returns: v.null(),
  handler: markAllReadHandler,
});
