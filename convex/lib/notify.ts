import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  categoryOf,
  defaultLinkFor,
  defaultTextFor,
  formatNotificationRand,
  pushPolicyOf,
  severityOf,
  type NotificationKind,
  type NotificationSeverity,
  type NotificationSnapshot,
  type NotificationTarget,
} from "./notificationSpecs";
import { pushSwitchAllows, pushToUser, pushLotsWon } from "./pushToUser";

export { formatNotificationRand };

/** What `notify` writes. Only the recipient, kind, eventKey are required. */
export interface NotifyArgs {
  /** The user the row belongs to (or "all" for a broadcast, never used here). */
  recipientId: string;
  /** What happened. Decides the category, default wording, link and push. */
  kind: NotificationKind;
  /** The record the row points at, resolved again when the inbox is read. */
  target?: NotificationTarget;
  /** The historical values the row keeps (never bank details or addresses). */
  snapshot?: NotificationSnapshot;
  /**
   * Identifies the event. A second `notify` with the same recipient and key is
   * a no-op (or an in-place refresh, see `onExisting`), so a retried write
   * never creates a second row.
   */
  eventKey: string;
  /** Overrides the default title (the in-app row and the push both use it). */
  title?: string;
  /** Overrides the default message. */
  message?: string;
  /** Overrides the default severity. */
  severity?: NotificationSeverity;
  /** Overrides the default link. */
  link?: string;
  /**
   * What to do when the event already has a row: `keep` leaves it alone (the
   * default); `refresh` rewrites it, marks it unread and moves it to now (used
   * for the one "New top bid" notice per open lot).
   */
  onExisting?: "keep" | "refresh";
  /** Set false to skip the push (the caller batches it). Default: the policy. */
  push?: boolean;
}

/**
 * Writes one notification, idempotently, and sends its push when the user's
 * switches allow it. The category, default wording, default link and push
 * policy come from the kind (`convex/lib/notificationSpecs.ts`); the push text
 * is the same text as the in-app row.
 *
 * @param ctx - The mutation context
 * @param args - What to write
 * @returns The new row's id, or null when the event already had a row
 */
export async function notify(
  ctx: MutationCtx,
  args: NotifyArgs
): Promise<Id<"notifications"> | null> {
  const snapshot: NotificationSnapshot = args.snapshot ?? {};
  const defaults = defaultTextFor(args.kind, snapshot);
  const title = args.title ?? defaults.title;
  const message = args.message ?? defaults.message;
  const link = args.link ?? defaultLinkFor(args.kind, args.target);
  const type = args.severity ?? severityOf(args.kind);
  const now = Date.now();

  const existing = await ctx.db
    .query("notifications")
    .withIndex("by_recipient_eventKey", (q) =>
      q.eq("recipientId", args.recipientId).eq("eventKey", args.eventKey)
    )
    .first();
  if (existing) {
    if (args.onExisting !== "refresh") return null;
    await ctx.db.patch("notifications", existing._id, {
      type,
      title,
      message,
      link,
      snapshot,
      isRead: false,
      createdAt: now,
    });
    return existing._id;
  }

  const id = await ctx.db.insert("notifications", {
    recipientId: args.recipientId,
    type,
    title,
    message,
    link,
    isRead: false,
    createdAt: now,
    kind: args.kind,
    category: categoryOf(args.kind),
    target: args.target,
    snapshot,
    eventKey: args.eventKey,
  });

  if (args.push !== false) {
    await pushIfAllowed(ctx, args.kind, args.recipientId, {
      title,
      body: message,
      url: link,
      tag: args.eventKey,
    });
  }
  return id;
}

/**
 * Sends a kind's push when the recipient's switches allow it (see
 * {@link pushPolicyOf}). Nothing is queued for a kind that is in-app only.
 *
 * @param ctx - The mutation context
 * @param kind - The notification kind
 * @param userId - The recipient
 * @param payload - The push text and link
 * @param payload.title - Push title
 * @param payload.body - Push body (the in-app message)
 * @param payload.url - In-app path the push opens
 * @param payload.tag - Replaces an earlier push with the same tag
 */
async function pushIfAllowed(
  ctx: MutationCtx,
  kind: NotificationKind,
  userId: string,
  payload: { title: string; body: string; url: string; tag: string }
): Promise<void> {
  switch (pushPolicyOf(kind)) {
    case "inAppOnly":
      return;
    case "watchedLots":
      if (await pushSwitchAllows(ctx, userId, "notificationsWatchedLots")) {
        await pushToUser(ctx, userId, payload);
      }
      return;
    case "lotsWon":
      await pushLotsWon(ctx, userId, payload);
      return;
    case "anySupportSwitch": {
      const switches = await Promise.all([
        pushSwitchAllows(ctx, userId, "notificationsWatchedLots"),
        pushSwitchAllows(ctx, userId, "notificationsLotsWon"),
        pushSwitchAllows(ctx, userId, "notificationsSalesOpening"),
      ]);
      if (switches.some(Boolean)) await pushToUser(ctx, userId, payload);
      return;
    }
  }
}

/**
 * Insert an in-app notification for one user, without a kind (legacy callers
 * and broadcasts). Prefer {@link notify}.
 *
 * @param ctx - The mutation context.
 * @param notification - Recipient and content.
 * @param notification.recipientId - The user to notify.
 * @param notification.type - Severity/tone of the notification.
 * @param notification.title - Short heading.
 * @param notification.message - Body text.
 * @param notification.link - In-app path the notification opens.
 */
export async function notifyUser(
  ctx: MutationCtx,
  notification: {
    recipientId: string;
    type: "info" | "success" | "warning" | "error" | "support_reply";
    title: string;
    message: string;
    link: string;
  }
): Promise<void> {
  await ctx.db.insert("notifications", {
    ...notification,
    isRead: false,
    createdAt: Date.now(),
  });
}

/** The most admins one notice is sent to. */
export const ADMIN_NOTIFY_CAP = 20;

/**
 * Insert an in-app notification for every admin (at most `ADMIN_NOTIFY_CAP`).
 * Each admin's row carries the same `eventKey`, so a retry adds nothing.
 *
 * @param ctx - The mutation context.
 * @param notification - The event shared by every admin's notice.
 * @param notification.kind - The admin task kind.
 * @param notification.target - The record to review.
 * @param notification.snapshot - Historical values.
 * @param notification.eventKey - Identifies the event.
 */
export async function notifyAdmins(
  ctx: MutationCtx,
  notification: {
    kind: NotificationKind;
    target?: NotificationTarget;
    snapshot?: NotificationSnapshot;
    eventKey: string;
  }
): Promise<void> {
  const admins = await ctx.db
    .query("profiles")
    .withIndex("by_role", (q) => q.eq("role", "admin"))
    .take(ADMIN_NOTIFY_CAP);
  for (const admin of admins) {
    await notify(ctx, { ...notification, recipientId: admin.userId });
  }
}
