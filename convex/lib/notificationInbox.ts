/**
 * Inbox reads (ADR 0024): keyset paging over the personal and broadcast
 * streams by `(createdAt, _id)`, and resolution of each row's target into the
 * card, thumbnail and current action the inbox shows.
 *
 * Paging is exact even when several rows share a timestamp: a page never
 * splits a timestamp group, so the order is always `createdAt` then `_id`,
 * both descending, whatever the index's internal tie order is.
 */

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { resolveSizedUrl } from "./photoViews";
import { getBiddingState } from "./bidGuard";
import {
  publicCatalogueSaleTitle,
  SHOWROOM_SALE_SEED_ID,
} from "./catalogueSaleCopy";
import { collectImageRefs } from "./lotSpecs";
import { canViewLot } from "./lotVisibility";
import {
  buyerPaymentLink,
  defaultTextFor,
  isBuyerPaymentKind,
  type NotificationCategory,
  type NotificationTarget,
} from "./notificationSpecs";
import { DEPOSIT_RECEIVED_KEY, DOCS_APPROVED_KEY } from "./registrationNotices";
import { getReturnLot } from "./returnLot";

/**
 * Most rows one inbox read returns. The inbox loads its list as one growing
 * read (Show more asks for more rows), so this is the longest list it shows.
 */
export const INBOX_PAGE_MAX = 200;
/** Unread rows counted before the count reports "more". */
export const UNREAD_CAP = 100;
/** Latest broadcasts considered for the unread count. */
export const BROADCAST_WINDOW = 100;
/** Rows read for one timestamp group (a group is never split). */
const TIE_CAP = 200;

/** Where the previous page ended. */
export interface InboxCursor {
  createdAt: number;
  id: string;
}

/**
 * Which rows a stream reads: one user's rows, optionally one category, and
 * optionally only the unread ones (the new-only view).
 */
export interface InboxStream {
  recipientId: string;
  category?: NotificationCategory;
  unread?: boolean;
}

/**
 * Whether a row comes after the cursor in inbox order (newest first, then
 * `_id` descending), the same order {@link streamHead} pages by.
 *
 * @param row - The row
 * @param cursor - The position of the last row of the previous page
 * @returns True when the row is later in the inbox than the cursor
 */
export function isAfterCursor(
  row: Doc<"notifications">,
  cursor: InboxCursor
): boolean {
  if (row.createdAt !== cursor.createdAt)
    return row.createdAt < cursor.createdAt;
  return row._id < cursor.id;
}

/**
 * Encodes the position after the last row of a page.
 *
 * @param cursor - The last row's position
 * @returns An opaque string for `continueCursor`
 */
export function encodeInboxCursor(cursor: InboxCursor | null): string {
  if (!cursor) return "";
  // The Convex runtime has no Buffer. The cursor is a number and an ASCII id.
  return btoa(JSON.stringify(cursor));
}

/**
 * Decodes a cursor, treating anything malformed as "start from the top".
 *
 * @param cursor - The client's cursor
 * @returns The position, or null for the first page
 */
export function decodeInboxCursor(
  cursor: string | null | undefined
): InboxCursor | null {
  if (!cursor) return null;
  try {
    const parsed: unknown = JSON.parse(atob(cursor));
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "createdAt" in parsed &&
      "id" in parsed &&
      typeof parsed.createdAt === "number" &&
      typeof parsed.id === "string"
    ) {
      return { createdAt: parsed.createdAt, id: parsed.id };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Orders rows newest first: `createdAt` descending, then `_id` descending.
 *
 * @param a - A row
 * @param b - Another row
 * @returns Negative when `a` comes first
 */
export function compareInboxRows(
  a: Doc<"notifications">,
  b: Doc<"notifications">
): number {
  if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
  if (a._id === b._id) return 0;
  return a._id < b._id ? 1 : -1;
}

/**
 * Reads rows of one stream at one timestamp (`eq`) or strictly before one
 * (`lt`, or the newest when unbounded), newest first.
 *
 * @param ctx - Query context
 * @param stream - The stream
 * @param bound - `{ eq }`, `{ lt }` or `{}`
 * @param bound.eq - The exact timestamp to read, when given
 * @param bound.lt - The timestamp rows must be strictly before, when given
 * @param take - Most rows to read
 * @returns The rows, newest first
 */
async function readWindow(
  ctx: QueryCtx,
  stream: InboxStream,
  bound: { eq?: number; lt?: number },
  take: number
): Promise<Doc<"notifications">[]> {
  const { eq, lt } = bound;
  const recipientId = stream.recipientId;
  if (stream.category !== undefined && stream.unread) {
    const category = stream.category;
    return await ctx.db
      .query("notifications")
      .withIndex(
        "by_recipientId_and_category_and_isRead_and_createdAt",
        (q) => {
          const base = q
            .eq("recipientId", recipientId)
            .eq("category", category)
            .eq("isRead", false);
          if (eq !== undefined) return base.eq("createdAt", eq);
          if (lt !== undefined) return base.lt("createdAt", lt);
          return base;
        }
      )
      .order("desc")
      .take(take);
  }
  if (stream.category !== undefined) {
    const category = stream.category;
    return await ctx.db
      .query("notifications")
      .withIndex("by_recipient_category_createdAt", (q) => {
        const base = q.eq("recipientId", recipientId).eq("category", category);
        if (eq !== undefined) return base.eq("createdAt", eq);
        if (lt !== undefined) return base.lt("createdAt", lt);
        return base;
      })
      .order("desc")
      .take(take);
  }
  if (stream.unread) {
    return await ctx.db
      .query("notifications")
      .withIndex("by_recipient_isRead_createdAt", (q) => {
        const base = q.eq("recipientId", recipientId).eq("isRead", false);
        if (eq !== undefined) return base.eq("createdAt", eq);
        if (lt !== undefined) return base.lt("createdAt", lt);
        return base;
      })
      .order("desc")
      .take(take);
  }
  return await ctx.db
    .query("notifications")
    .withIndex("by_recipient_createdAt", (q) => {
      const base = q.eq("recipientId", recipientId);
      if (eq !== undefined) return base.eq("createdAt", eq);
      if (lt !== undefined) return base.lt("createdAt", lt);
      return base;
    })
    .order("desc")
    .take(take);
}

/**
 * The broadcasts a viewer has not read, among the latest {@link BROADCAST_WINDOW}.
 * The unread count and the new-only view both read this window, so they agree.
 *
 * @param ctx - Query context
 * @param userId - The viewer
 * @returns The unread broadcasts, newest first
 */
export async function unreadBroadcastWindow(
  ctx: QueryCtx,
  userId: string
): Promise<Doc<"notifications">[]> {
  const broadcasts = await ctx.db
    .query("notifications")
    .withIndex("by_recipient_createdAt", (q) => q.eq("recipientId", "all"))
    .order("desc")
    .take(BROADCAST_WINDOW);
  const unread: Doc<"notifications">[] = [];
  for (const broadcast of broadcasts) {
    const receipt = await ctx.db
      .query("readReceipts")
      .withIndex("by_user_notification", (q) =>
        q.eq("userId", userId).eq("notificationId", broadcast._id)
      )
      .unique();
    if (receipt === null) unread.push(broadcast);
  }
  return unread;
}

/**
 * The first unread broadcasts after `cursor`, in inbox order, from the same
 * window as {@link unreadBroadcastWindow}.
 *
 * @param ctx - Query context
 * @param userId - The viewer
 * @param cursor - Where the previous page ended, or null for the top
 * @param need - How many rows the caller wants
 * @returns The rows, in inbox order
 */
export async function unreadBroadcastHead(
  ctx: QueryCtx,
  userId: string,
  cursor: InboxCursor | null,
  need: number
): Promise<Doc<"notifications">[]> {
  const unread = await unreadBroadcastWindow(ctx, userId);
  return unread
    .filter((row) => cursor === null || isAfterCursor(row, cursor))
    .sort(compareInboxRows)
    .slice(0, need);
}

/**
 * The first rows of a stream that come after `cursor`, in inbox order. Returns
 * at least `need` rows when the stream has them, always as an exact prefix of
 * the stream's order (a timestamp group is read whole, never cut).
 *
 * @param ctx - Query context
 * @param stream - The stream
 * @param cursor - Where the previous page ended, or null for the top
 * @param need - How many rows the caller wants
 * @returns The rows, in inbox order
 */
export async function streamHead(
  ctx: QueryCtx,
  stream: InboxStream,
  cursor: InboxCursor | null,
  need: number
): Promise<Doc<"notifications">[]> {
  const out: Doc<"notifications">[] = [];
  if (cursor) {
    // Rows sharing the cursor's timestamp that come after it in `_id` order.
    const ties = await readWindow(
      ctx,
      stream,
      { eq: cursor.createdAt },
      TIE_CAP
    );
    out.push(
      ...ties.filter((row) => row._id < cursor.id).sort(compareInboxRows)
    );
    if (out.length >= need) return out;
  }
  const want = need - out.length;
  const bound = cursor ? { lt: cursor.createdAt } : {};
  let rest = await readWindow(ctx, stream, bound, want);
  if (rest.length === want) {
    // The last timestamp group may continue past the window: read it whole.
    const last = rest[rest.length - 1].createdAt;
    const group = await readWindow(ctx, stream, { eq: last }, TIE_CAP);
    rest = [...rest.filter((row) => row.createdAt > last), ...group];
  }
  out.push(...rest.sort(compareInboxRows));
  return out;
}

/** What a viewer may see of a target. */
export interface InboxViewer {
  userId: string;
  isAdmin: boolean;
}

/** How a row's target resolved. */
export type InboxResolution = "current" | "removed" | "withdrawn" | "none";

/** The card a row shows for its record. */
export interface InboxCard {
  title?: string;
  thumbnailUrl?: string;
}

/** The action a row offers. */
export interface InboxAction {
  label: string;
  href: string;
}

/** A resolved row's presentation. */
export interface ResolvedInboxRow {
  resolution: InboxResolution;
  card?: InboxCard;
  action?: InboxAction;
  /** Replaces the stored title when its catalogue wording has gone out of date. */
  title?: string;
  /** Replaces the stored message when that has gone out of date. */
  message?: string;
  /**
   * For a buyer's payment row: unpaid and due within a day, so it stays at the
   * top of Today until it is paid (owner decision D-2).
   */
  pinnedUntilPaid?: boolean;
  /** The row stays readable but its stored link must not be sent. */
  hideLink?: boolean;
  /** Replaces a stale stored destination. */
  link?: string;
}

/** A payment is pinned when its pay-by time is within this window (D-2). */
const PIN_WINDOW_MS = 24 * 60 * 60 * 1000;

const BROWSE: InboxAction = { label: "Browse sales", href: "/auctions" };
const VIEW_WON: InboxAction = {
  label: "View won lots",
  href: buyerPaymentLink(),
};

// These notices predate typed targets. Match their original titles and link
// so a generic My Bids notice still opens its original destination.
const LEGACY_PAYMENT_TITLES = new Set([
  "You won this lot",
  "Payment received",
  "Payment due tomorrow",
]);

/**
 * The first image of a lot as a public URL, when it is a stored upload.
 *
 * @param ctx - Query context
 * @param lot - The lot
 * @returns The URL, or undefined
 */
async function thumbnailOf(
  ctx: QueryCtx,
  lot: Doc<"lots">
): Promise<string | undefined> {
  const [ref] = collectImageRefs(lot.images);
  if (!ref) return undefined;
  const stored = ctx.db.system.normalizeId("_storage", ref);
  if (!stored) return undefined;
  return await resolveSizedUrl(ctx.storage, lot, ref, "thumb");
}

/**
 * Whether the viewer has bid on a lot.
 *
 * @param ctx - Query context
 * @param lotId - The lot
 * @param userId - The viewer
 * @returns True when the viewer has a bid on it
 */
async function hasBid(
  ctx: QueryCtx,
  lotId: Id<"lots">,
  userId: string
): Promise<boolean> {
  const bid = await ctx.db
    .query("bids")
    .withIndex("by_bidder_lot", (q) =>
      q.eq("bidderId", userId).eq("lotId", lotId)
    )
    .first();
  return bid !== null;
}

/**
 * Whether a lot can be bid on now: assigned to a published sale whose window
 * is open. The lot page shows its bid form on the same rule.
 *
 * @param ctx - Query context
 * @param lot - The lot
 * @param now - The reference time in milliseconds
 * @returns True while the lot is open for bidding
 */
async function canBidNow(
  ctx: QueryCtx,
  lot: Doc<"lots">,
  now: number
): Promise<boolean> {
  if (lot.status !== "assigned" || lot.auctionId === undefined) return false;
  const sale = await ctx.db.get("auctions", lot.auctionId);
  if (sale?.status !== "published") return false;
  const effectiveEnd = lot.extendedEndTime ?? sale.endTime;
  return sale.startTime <= now && now < effectiveEnd;
}

/**
 * The action a lot notice offers. An outbid notice offers "Bid again" only
 * while the lot is open for bidding; once it has closed, sold or unpublished
 * it offers the lot itself.
 *
 * @param ctx - Query context
 * @param row - The notification row
 * @param lot - The lot the row points at
 * @returns The action
 */
async function lotActionOf(
  ctx: QueryCtx,
  row: Doc<"notifications">,
  lot: Doc<"lots">
): Promise<InboxAction> {
  if (row.kind === "outbid") {
    return (await canBidNow(ctx, lot, Date.now()))
      ? { label: "Bid again", href: `/auction/${lot._id}?bid=next` }
      : { label: "View lot", href: `/auction/${lot._id}` };
  }
  if (row.kind === "reserveDecisionNeeded") {
    return { label: "Review top bid", href: `/auction/${lot._id}` };
  }
  if (row.kind === "lotReturned" || row.kind === "lotApprovedInSale") {
    return { label: "View listing", href: "/dashboard/listings" };
  }
  return { label: "View lot", href: `/auction/${lot._id}` };
}

/** Said on a "step done" notice once the buyer may bid; true before a sale opens too. */
const APPROVED_MESSAGE = "You're approved to bid.";

/**
 * What a "step done" registration notice says and offers once the buyer may
 * bid: a current message, since the stored one may still ask for the other
 * step, and the way back to the lot they started from. While anything is still
 * outstanding the row is left as stored and opens the status page.
 *
 * @param ctx - Query context
 * @param row - The notification row
 * @param viewer - The caller
 * @returns The message and action to overlay, or nothing
 */
async function approvedNotice(
  ctx: QueryCtx,
  row: Doc<"notifications">,
  viewer: InboxViewer
): Promise<Pick<ResolvedInboxRow, "message" | "action">> {
  const stepDone = [DOCS_APPROVED_KEY, DEPOSIT_RECEIVED_KEY].some(
    (prefix) => row.eventKey?.startsWith(prefix) === true
  );
  if (!stepDone || row.recipientId !== viewer.userId) return {};
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", viewer.userId))
    .unique();
  if (!profile || (await getBiddingState(ctx, profile)).kind !== "ok") {
    return {};
  }
  const message = APPROVED_MESSAGE;
  const lot = await getReturnLot(ctx, profile.registrationLotId);
  if (lot === null) return { message };
  if (lot.state === "gone") {
    return { message, action: { label: "See sales", href: "/" } };
  }
  const name =
    lot.lotNumber === undefined ? "lot" : `Lot ${String(lot.lotNumber)}`;
  return {
    message,
    action: {
      label: `${lot.started ? "Bid on" : "View"} ${name}`,
      href: `/auction/${lot.lotId}`,
    },
  };
}

/**
 * Overlays the exact legacy showroom approval text on a seller's own notice.
 * Approval event keys record the original sale even after a lot is reassigned.
 *
 * @param ctx - Query context
 * @param row - The seller's stored inbox row
 * @param lotId - The lot the row points to
 * @returns Replacement message when the old default copy can be verified
 */
async function showroomApprovalMessage(
  ctx: QueryCtx,
  row: Doc<"notifications">,
  lotId: Id<"lots">
): Promise<Pick<ResolvedInboxRow, "message">> {
  const { kind, snapshot, eventKey } = row;
  if (kind !== "lotApprovedInSale" || snapshot?.saleName === undefined)
    return {};

  const saleName = publicCatalogueSaleTitle({
    seedId: SHOWROOM_SALE_SEED_ID,
    title: snapshot.saleName,
  });
  if (saleName === snapshot.saleName) return {};
  const originalText = defaultTextFor(kind, snapshot);
  if (row.title !== originalText.title || row.message !== originalText.message)
    return {};

  const prefix = `in-sale:${lotId}:`;
  if (!eventKey?.startsWith(prefix)) return {};
  const auctionId = ctx.db.normalizeId(
    "auctions",
    eventKey.slice(prefix.length)
  );
  const auction = auctionId ? await ctx.db.get("auctions", auctionId) : null;
  if (auction?.seedId !== SHOWROOM_SALE_SEED_ID) return {};
  return { message: defaultTextFor(kind, { ...snapshot, saleName }).message };
}

/**
 * Resolves one row's target for a viewer: the authorised card, thumbnail and
 * the current action, or the removed / withdrawn states. A row without a
 * target resolves to `none` and opens by its link.
 *
 * A lot row shows the live lot only when the caller may see it
 * ({@link canViewLot}, which reads the caller from `ctx`, so `viewer` must be
 * the caller). Someone involved with a lot they may no longer see keeps the
 * stored notice, without the lot or a link.
 *
 * @param ctx - Query context
 * @param row - The notification row
 * @param viewer - The caller
 * @returns The resolved presentation
 */
export async function resolveInboxRow(
  ctx: QueryCtx,
  row: Doc<"notifications">,
  viewer: InboxViewer
): Promise<ResolvedInboxRow> {
  const target: NotificationTarget | undefined = row.target;
  const isPersonalPayment =
    row.recipientId === viewer.userId &&
    (isBuyerPaymentKind(row.kind) ||
      (row.kind === undefined &&
        row.link === "/dashboard/bids" &&
        LEGACY_PAYMENT_TITLES.has(row.title)));
  if (target === undefined) {
    return {
      resolution: "none",
      link: isPersonalPayment ? VIEW_WON.href : undefined,
    };
  }
  const snapshotTitle = row.snapshot?.lotTitle;
  const removed = (
    title: string | undefined,
    action: InboxAction = BROWSE
  ): ResolvedInboxRow => ({
    resolution: "removed",
    card: title === undefined ? undefined : { title },
    action,
  });
  const withdrawn: ResolvedInboxRow = { resolution: "withdrawn" };

  switch (target.type) {
    case "lot": {
      const lot = await ctx.db.get("lots", target.lotId);
      if (!lot) return removed(snapshotTitle);
      if (!(await canViewLot(ctx, lot))) {
        const involved =
          lot.sellerId === viewer.userId ||
          lot.winnerId === viewer.userId ||
          (await hasBid(ctx, lot._id, viewer.userId));
        if (!involved) return withdrawn;
        return {
          resolution: "none",
          card:
            snapshotTitle === undefined ? undefined : { title: snapshotTitle },
          hideLink: true,
        };
      }
      return {
        resolution: "current",
        card: { title: lot.title, thumbnailUrl: await thumbnailOf(ctx, lot) },
        action: await lotActionOf(ctx, row, lot),
        ...(row.recipientId === viewer.userId && lot.sellerId === viewer.userId
          ? await showroomApprovalMessage(ctx, row, lot._id)
          : {}),
      };
    }
    case "payment": {
      const payment = await ctx.db.get("lotPayments", target.paymentId);
      if (!payment) {
        return isPersonalPayment
          ? { ...removed(snapshotTitle, VIEW_WON), link: VIEW_WON.href }
          : removed(snapshotTitle);
      }
      const allowed =
        viewer.isAdmin ||
        payment.buyerId === viewer.userId ||
        payment.sellerId === viewer.userId;
      if (!allowed) return withdrawn;
      const lot = await ctx.db.get("lots", payment.lotId);
      const card: InboxCard = lot
        ? { title: lot.title, thumbnailUrl: await thumbnailOf(ctx, lot) }
        : { title: snapshotTitle };
      const isSeller = !viewer.isAdmin && payment.sellerId === viewer.userId;
      const isBuyer = !viewer.isAdmin && payment.buyerId === viewer.userId;
      if (isBuyer && !isSeller && !lot) {
        return { ...removed(snapshotTitle, VIEW_WON), link: VIEW_WON.href };
      }
      const pinnedUntilPaid =
        isBuyer &&
        payment.status !== "confirmed" &&
        payment.payBy - Date.now() <= PIN_WINDOW_MS;
      const action: InboxAction = viewer.isAdmin
        ? { label: "Check payment", href: "/admin/payments" }
        : isSeller
          ? {
              label: "View sale",
              href: `/dashboard/listings/${String(payment.lotId)}/sale`,
            }
          : {
              label:
                payment.status === "confirmed"
                  ? "Collection details"
                  : payment.status === "paid_claimed"
                    ? "Payment status"
                    : "Pay now",
              href: buyerPaymentLink(payment.lotId),
            };
      return {
        resolution: "current",
        card,
        action,
        link: isBuyer && !isSeller ? action.href : undefined,
        pinnedUntilPaid,
      };
    }
    case "deposit": {
      const deposit = await ctx.db.get(
        "registrationDeposits",
        target.depositId
      );
      if (!deposit) return removed(undefined);
      if (!viewer.isAdmin && deposit.userId !== viewer.userId) return withdrawn;
      return {
        resolution: "current",
        action: viewer.isAdmin
          ? { label: "Review refund", href: "/admin/deposits" }
          : { label: "View deposit", href: "/account" },
      };
    }
    case "lotReview": {
      if (!viewer.isAdmin) return withdrawn;
      const lot = await ctx.db.get("lots", target.lotId);
      if (!lot) return removed(snapshotTitle);
      return {
        resolution: "current",
        card: { title: lot.title, thumbnailUrl: await thumbnailOf(ctx, lot) },
        action:
          lot.status === "pending_review"
            ? { label: "Review lot", href: "/admin/lots" }
            : { label: "Already reviewed", href: "/admin/lots" },
      };
    }
    case "payout": {
      const payout = await ctx.db.get("sellerPayouts", target.payoutId);
      if (!payout) return removed(snapshotTitle);
      if (!viewer.isAdmin && payout.sellerId !== viewer.userId)
        return withdrawn;
      const lot = await ctx.db.get("lots", payout.lotId);
      return {
        resolution: "current",
        card: lot
          ? { title: lot.title, thumbnailUrl: await thumbnailOf(ctx, lot) }
          : { title: snapshotTitle },
        action: {
          label: "View payout",
          href: `/dashboard/listings/${String(payout.lotId)}/sale`,
        },
      };
    }
    case "sellerBio": {
      if (!viewer.isAdmin && target.userId !== viewer.userId) return withdrawn;
      return {
        resolution: "current",
        action: viewer.isAdmin
          ? { label: "Review bio", href: "/admin/seller-bios" }
          : undefined,
      };
    }
    case "supportTicket": {
      const ticket = await ctx.db.get("supportTickets", target.ticketId);
      if (!ticket) return removed(undefined);
      if (!viewer.isAdmin && ticket.userId !== viewer.userId) return withdrawn;
      return {
        resolution: "current",
        card: { title: ticket.subject },
        action: {
          label: "Open ticket",
          href: `/support/tickets/${String(target.ticketId)}`,
        },
      };
    }
    case "sale": {
      const auction = await ctx.db.get("auctions", target.auctionId);
      if (!auction) return removed(row.snapshot?.saleName);
      const savedSaleName = row.snapshot?.saleName;
      const title =
        row.kind === "saleOpening" &&
        savedSaleName !== undefined &&
        row.title === `${savedSaleName} is open`
          ? `${publicCatalogueSaleTitle({ seedId: auction.seedId, title: savedSaleName })} is open`
          : row.title;
      return {
        resolution: "current",
        title,
        card: { title: publicCatalogueSaleTitle(auction) },
        action: {
          label: "View sale",
          href: `/auctions/${String(target.auctionId)}`,
        },
      };
    }
    case "registration":
      return {
        resolution: "current",
        ...(await approvedNotice(ctx, row, viewer)),
      };
  }
}
