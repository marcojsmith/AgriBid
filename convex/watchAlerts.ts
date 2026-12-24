import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { isWatchAlertsEnabled } from "./admin/platformSettings";
import {
  CLOSING_SOON_MAX_NOTIFICATIONS,
  CLOSING_SOON_WINDOW_MS,
} from "./constants";
import { notify, saleScope } from "./lib/notify";
import type { PushMessage } from "./lib/pushDelivery";
import {
  latestOpenCloseTime,
  lotCloseTime,
  STAGGER_LOOKBACK_MS,
} from "./lib/lotClose";

export { formatSastTime } from "./lib/notificationSpecs";

const NBSP = " ";

/**
 * Formats a rand amount for a push body, e.g. `R 450 000`, using a no-break
 * space between the currency sign and every thousands group so the amount
 * never wraps. Convex code cannot import `src/lib`, so this mirrors it.
 *
 * @param amount - Whole rand amount
 * @returns The formatted amount
 */
export function formatRandPush(amount: number): string {
  const digits = String(Math.round(amount));
  const groups: string[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(digits.slice(Math.max(0, end - 3), end));
  }
  return `R${NBSP}${groups.join(NBSP)}`;
}

/**
 * Whether a user's saved notification settings (Settings -> Notifications)
 * allow this alert. No saved row means the defaults: both alerts on.
 *
 * @param ctx - Mutation context
 * @param userId - The recipient
 * @param kind - `outbid` follows "Outbid alerts"; `closing` follows "Watchlist
 *   ending alerts", which only allows the 1-hour alert when unset or `1h`
 * @returns True when the alert may be sent
 */
async function allowsAlert(
  ctx: MutationCtx,
  userId: string,
  kind: "outbid" | "closing"
): Promise<boolean> {
  const prefs = await ctx.db
    .query("userPreferences")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .first();
  // The "Watched lots" switch turns both alerts off; the legacy settings below
  // still apply for users who switched one of them off before it existed.
  if (prefs?.notificationsWatchedLots === false) return false;
  if (kind === "outbid") return prefs?.notificationsBidOutbid !== false;
  const ending = prefs?.notificationsWatchlistEnding;
  return ending === undefined || ending === "1h";
}

/**
 * Tells the previous leader they were outbid, when the leader changed, the
 * previous leader is not the bidder, they also watch the lot and the setting
 * is on. Creates the in-app notification and schedules the push.
 *
 * @param ctx - Mutation context
 * @param args - The lot, the leaders before and after the bid and the new price
 * @param args.lot - The lot that was bid on
 * @param args.previousLeaderId - Leader before the bid (undefined on a first bid)
 * @param args.newLeaderId - Leader after the bid, including any proxy counter-bid
 * @param args.bidderId - The caller who placed the bid
 * @param args.amount - The leading amount after the bid
 */
export async function notifyOutbidWatcher(
  ctx: MutationCtx,
  args: {
    lot: Doc<"lots">;
    previousLeaderId: string | undefined;
    newLeaderId: string | undefined;
    bidderId: string;
    amount: number;
  }
): Promise<void> {
  const { lot, previousLeaderId } = args;
  if (
    previousLeaderId === undefined ||
    previousLeaderId === args.bidderId ||
    previousLeaderId === args.newLeaderId
  ) {
    return;
  }
  if (!(await isWatchAlertsEnabled(ctx))) return;
  const watching = await ctx.db
    .query("watchlist")
    .withIndex("by_user_lot", (q) =>
      q.eq("userId", previousLeaderId).eq("lotId", lot._id)
    )
    .first();
  if (!watching || !(await allowsAlert(ctx, previousLeaderId, "outbid"))) {
    return;
  }
  // One row per outbid event: the amount and the outbid leader make the key.
  await notify(ctx, {
    recipientId: previousLeaderId,
    kind: "outbid",
    target: { type: "lot", lotId: lot._id },
    snapshot: {
      lotTitle: lot.title,
      lotNumber: lot.lotNumber,
      amount: args.amount,
    },
    eventKey: `outbid:${lot._id}:${saleScope(lot.auctionId)}:${String(args.amount)}:${previousLeaderId}`,
    pushTag: `outbid-${lot._id}`,
  });
}

/**
 * Sends the "closing in 1 hour" alert to every watcher of the open lots of
 * published sales that close within the hour, once per lot
 * (`closingSoonNotifiedAt`). A staggered sale's lots are alerted one by one, as
 * each comes within the hour of its own close.
 * Bounded to {@link CLOSING_SOON_MAX_NOTIFICATIONS} watcher notifications per
 * run. A lot whose watchers do not all fit is left part-done (its
 * `closingSoonCursor` remembers the last watcher alerted, so nobody is alerted
 * twice) and only gets `closingSoonNotifiedAt` once the last watcher is done;
 * `hasMore` tells the gated cron wrapper to reschedule.
 *
 * @param ctx - Mutation context
 * @param now - Current time (ms)
 * @returns How many watchers were notified and whether more may remain
 */
export async function sendClosingSoonAlertsHandler(
  ctx: MutationCtx,
  now: number
): Promise<{ notified: number; hasMore: boolean }> {
  if (!(await isWatchAlertsEnabled(ctx)))
    return { notified: 0, hasMore: false };

  let notified = 0;
  let hasMore = false;
  // Every watcher's push, sent as one batch at the end of the run.
  const messages: PushMessage[] = [];

  const sales = ctx.db.query("auctions").withIndex("by_status_endTime", (q) =>
    q
      .eq("status", "published")
      .gt("endTime", now - STAGGER_LOOKBACK_MS)
      .lte("endTime", now + CLOSING_SOON_WINDOW_MS)
  );
  sales: for await (const sale of sales) {
    const staggered = sale.lotCloseGapSeconds !== undefined;
    // Past its end time, only a staggered sale with a lot still to close has
    // anything to alert. Checked first so its lots are not re-read every run.
    if (
      sale.endTime <= now &&
      (!staggered || (await latestOpenCloseTime(ctx, sale)) <= now)
    ) {
      continue;
    }
    const lots = ctx.db
      .query("lots")
      .withIndex("by_status_auctionId", (q) =>
        q.eq("status", "assigned").eq("auctionId", sale._id)
      );
    for await (const lot of lots) {
      if (lot.closingSoonNotifiedAt !== undefined) continue;
      const closesAt = lotCloseTime(lot, sale);
      if (
        staggered &&
        (closesAt <= now || closesAt > now + CLOSING_SOON_WINDOW_MS)
      ) {
        continue;
      }
      const remaining = CLOSING_SOON_MAX_NOTIFICATIONS - notified;
      if (remaining <= 0) {
        hasMore = true;
        break sales;
      }
      // Resume after the last watcher a previous run finished; one extra row
      // tells whether more are left.
      const after = lot.closingSoonCursor ?? -1;
      const page = await ctx.db
        .query("watchlist")
        .withIndex("by_lot", (q) =>
          q.eq("lotId", lot._id).gt("_creationTime", after)
        )
        .take(remaining + 1);
      const done = page.length <= remaining;
      const watchers = page.slice(0, remaining);
      for (const watcher of watchers) {
        if (!(await allowsAlert(ctx, watcher.userId, "closing"))) continue;
        await notify(ctx, {
          recipientId: watcher.userId,
          kind: "watchedLotClosing",
          target: { type: "lot", lotId: lot._id },
          snapshot: {
            lotTitle: lot.title,
            lotNumber: lot.lotNumber,
            closesAt,
          },
          // The close time keys the event: a lot reassigned into a later
          // sale (or pushed back) is alerted again.
          eventKey: `closing:${lot._id}:${String(closesAt)}`,
          pushTag: `closing-${lot._id}`,
          collectPushInto: messages,
        });
      }
      notified += watchers.length;
      if (done) {
        await ctx.db.patch("lots", lot._id, {
          closingSoonNotifiedAt: now,
          closingSoonCursor: undefined,
        });
      } else {
        await ctx.db.patch("lots", lot._id, {
          closingSoonCursor: watchers[watchers.length - 1]._creationTime,
        });
        hasMore = true;
        break sales;
      }
    }
  }

  if (messages.length > 0) {
    await ctx.scheduler.runAfter(0, internal.pushNode.sendPushBatch, {
      messages,
    });
  }
  return { notified, hasMore };
}
