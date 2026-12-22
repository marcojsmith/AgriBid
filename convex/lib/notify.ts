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
import {
  lotOutcomePushAllows,
  pushMessagesForUser,
  pushSwitchAllows,
  type PushPayload,
} from "./pushToUser";
import { isQuietHours, throttledPushMessages } from "./pushLimits";
import type { PushMessage } from "./pushDelivery";
import { internal } from "../_generated/api";

export { formatNotificationRand };

/**
 * The sale part of an event key. A lot can be sold, unsold and relisted, so
 * every notice about its sale cycle is keyed by the sale as well as the lot.
 *
 * @param auctionId - The sale the event happened in
 * @returns A stable string for the key
 */
export function saleScope(auctionId: string | undefined): string {
  return auctionId ?? "none";
}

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
   * What to do when the event already has a row. `keep` leaves it alone (the
   * default). `refresh` rewrites it, marks it unread and moves it to now (the
   * seller's one "New top bid" notice per open lot). `refreshIfChanged` keeps
   * one row per payment as its state moves: a new kind marks it unread and
   * moves it to now, new wording alone only updates the text, and an identical
   * event does nothing.
   */
  onExisting?: "keep" | "refresh" | "refreshIfChanged";
  /** Set false to skip the push (the caller batches it). Default: the policy. */
  push?: boolean;
  /** Replaces the push tag (default: the event key). Per-lot tags make a newer push replace the last. */
  pushTag?: string;
  /** The push body, when it should differ from the in-app message (the pay-by push has no amount). */
  pushBody?: string;
  /** Collects the push messages instead of scheduling them, so one batch can carry many notices. */
  collectPushInto?: PushMessage[];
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
  let id: Id<"notifications">;
  if (existing) {
    if (args.onExisting === "refresh") {
      await ctx.db.patch("notifications", existing._id, {
        type,
        title,
        message,
        link,
        snapshot,
        kind: args.kind,
        category: categoryOf(args.kind),
        target: args.target,
        isRead: false,
        createdAt: now,
      });
    } else if (args.onExisting === "refreshIfChanged") {
      const stateChanged = existing.kind !== args.kind;
      const textChanged =
        existing.title !== title || existing.message !== message;
      if (!stateChanged && !textChanged) return null;
      if (stateChanged) {
        await ctx.db.patch("notifications", existing._id, {
          type,
          title,
          message,
          link,
          snapshot,
          kind: args.kind,
          category: categoryOf(args.kind),
          target: args.target,
          isRead: false,
          createdAt: now,
        });
      } else {
        await ctx.db.patch("notifications", existing._id, {
          title,
          message,
          snapshot,
        });
      }
    } else {
      return null;
    }
    id = existing._id;
  } else {
    id = await ctx.db.insert("notifications", {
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
  }

  if (args.push !== false) {
    await sendPushFor(ctx, args, {
      title,
      body: args.pushBody ?? message,
      url: link,
      tag: args.pushTag ?? args.eventKey,
    });
  }
  return id;
}

/**
 * Attempts a settlement notice without failing the settlement on a delivery error.
 * @param ctx - Mutation context.
 * @param args - Notice to write.
 */
export async function notifyBestEffort(
  ctx: MutationCtx,
  args: NotifyArgs
): Promise<void> {
  try {
    await notify(ctx, args);
  } catch (error) {
    console.error(`Could not deliver ${args.kind} notice`, error);
  }
}

/**
 * Sends (or collects) a notice's push, applying the kind's policy, quiet hours
 * and the per-lot limit.
 *
 * @param ctx - The mutation context
 * @param args - The notice being written
 * @param payload - The push text and link
 */
export async function sendPushFor(
  ctx: MutationCtx,
  args: Pick<NotifyArgs, "kind" | "recipientId" | "target" | "collectPushInto">,
  payload: PushPayload
): Promise<void> {
  const messages = await pushMessagesFor(
    ctx,
    args.kind,
    args.recipientId,
    payload,
    args.target
  );
  if (args.collectPushInto) {
    args.collectPushInto.push(...messages);
  } else if (messages.length > 0) {
    await ctx.scheduler.runAfter(0, internal.pushNode.sendPushBatch, {
      messages,
    });
  }
}

/**
 * The push messages for a notice, given the kind's policy (see
 * {@link pushPolicyOf}). Watched-lot pushes are held in quiet hours (21:00 to
 * 06:00 SAST) and limited to one per lot per 30 minutes. Payment pushes are
 * exempt from both. In-app-only kinds send nothing.
 *
 * @param ctx - The mutation context
 * @param kind - The notification kind
 * @param userId - The recipient
 * @param payload - The push text and link
 * @param target - The notice's target, for the per-lot limit
 * @returns The messages to send now (empty when none apply)
 */
async function pushMessagesFor(
  ctx: MutationCtx,
  kind: NotificationKind,
  userId: string,
  payload: PushPayload,
  target: NotificationTarget | undefined
): Promise<PushMessage[]> {
  switch (pushPolicyOf(kind)) {
    case "inAppOnly":
      return [];
    case "watchedLots": {
      if (isQuietHours(Date.now())) return [];
      const allowed =
        kind === "watchedLotSold" || kind === "watchedLotNotSold"
          ? await lotOutcomePushAllows(ctx, userId)
          : await pushSwitchAllows(ctx, userId, "notificationsWatchedLots");
      if (!allowed) return [];
      if (target?.type === "lot") {
        return await throttledPushMessages(
          ctx,
          userId,
          target.lotId,
          kind,
          payload
        );
      }
      return await pushMessagesForUser(ctx, userId, payload);
    }
    case "lotsWon":
      // Payment pushes are exempt from quiet hours and the per-lot limit.
      if (!(await pushSwitchAllows(ctx, userId, "notificationsLotsWon"))) {
        return [];
      }
      return await pushMessagesForUser(ctx, userId, payload);
    case "anySupportSwitch": {
      const switches = await Promise.all([
        pushSwitchAllows(ctx, userId, "notificationsWatchedLots"),
        pushSwitchAllows(ctx, userId, "notificationsLotsWon"),
        pushSwitchAllows(ctx, userId, "notificationsSalesOpening"),
      ]);
      if (!switches.some(Boolean)) return [];
      return await pushMessagesForUser(ctx, userId, payload);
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
