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
import { collectImageRefs } from "./lotSpecs";
import { PUBLIC_STATUSES } from "../auctions/queries/lotPage";
import type {
  NotificationCategory,
  NotificationTarget,
} from "./notificationSpecs";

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

/** Which rows a stream reads: one user's rows, optionally one category. */
export interface InboxStream {
  recipientId: string;
  category?: NotificationCategory;
}

/**
 * Encodes the position after the last row of a page.
 *
 * @param cursor - The last row's position
 * @returns An opaque string for `continueCursor`
 */
export function encodeInboxCursor(cursor: InboxCursor | null): string {
  if (!cursor) return "";
  return Buffer.from(JSON.stringify(cursor)).toString("base64");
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
    const parsed: unknown = JSON.parse(
      Buffer.from(cursor, "base64").toString("utf8")
    );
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
 * @param bound.eq
 * @param bound.lt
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
  if (stream.category !== undefined) {
    const category = stream.category;
    return await ctx.db
      .query("notifications")
      .withIndex("by_recipient_category_createdAt", (q) => {
        const base = q
          .eq("recipientId", stream.recipientId)
          .eq("category", category);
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
      const base = q.eq("recipientId", stream.recipientId);
      if (eq !== undefined) return base.eq("createdAt", eq);
      if (lt !== undefined) return base.lt("createdAt", lt);
      return base;
    })
    .order("desc")
    .take(take);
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
  /**
   * For a buyer's payment row: unpaid and due within a day, so it stays at the
   * top of Today until it is paid (owner decision D-2).
   */
  pinnedUntilPaid?: boolean;
}

/** A payment is pinned when its pay-by time is within this window (D-2). */
const PIN_WINDOW_MS = 24 * 60 * 60 * 1000;

const BROWSE: InboxAction = { label: "Browse auctions", href: "/auctions" };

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
  return (await ctx.storage.getUrl(stored)) ?? undefined;
}

/**
 * Whether any signed-in user may read a lot: a public status, not hidden by
 * reports, and, while it is only assigned, in a published sale rather than a
 * draft.
 *
 * @param ctx - Query context
 * @param lot - The lot
 * @returns True for a public lot
 */
async function isPublicLot(ctx: QueryCtx, lot: Doc<"lots">): Promise<boolean> {
  if (!PUBLIC_STATUSES.includes(lot.status) || lot.hiddenByFlags) return false;
  if (lot.status !== "assigned") return true;
  if (lot.auctionId === undefined) return false;
  const sale = await ctx.db.get("auctions", lot.auctionId);
  return sale?.status === "published";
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
 * Resolves one row's target for a viewer: the authorised card, thumbnail and
 * the current action, or the removed / withdrawn states. A row without a
 * target resolves to `none` and opens by its link.
 *
 * @param ctx - Query context
 * @param row - The notification row
 * @param viewer - Who is reading
 * @returns The resolved presentation
 */
export async function resolveInboxRow(
  ctx: QueryCtx,
  row: Doc<"notifications">,
  viewer: InboxViewer
): Promise<ResolvedInboxRow> {
  const target: NotificationTarget | undefined = row.target;
  if (target === undefined) return { resolution: "none" };
  const snapshotTitle = row.snapshot?.lotTitle;
  const removed = (title: string | undefined): ResolvedInboxRow => ({
    resolution: "removed",
    card: title === undefined ? undefined : { title },
    action: BROWSE,
  });
  const withdrawn: ResolvedInboxRow = { resolution: "withdrawn" };

  switch (target.type) {
    case "lot": {
      const lot = await ctx.db.get("lots", target.lotId);
      if (!lot) return removed(snapshotTitle);
      // Any signed-in user may read a public lot; the rest is limited to the
      // people involved with it.
      const allowed =
        viewer.isAdmin ||
        lot.sellerId === viewer.userId ||
        lot.winnerId === viewer.userId ||
        (await isPublicLot(ctx, lot)) ||
        (await hasBid(ctx, lot._id, viewer.userId));
      if (!allowed) return withdrawn;
      return {
        resolution: "current",
        card: { title: lot.title, thumbnailUrl: await thumbnailOf(ctx, lot) },
        action:
          row.kind === "outbid"
            ? { label: "Bid again", href: `/auction/${lot._id}?bid=next` }
            : row.kind === "reserveDecisionNeeded"
              ? { label: "Review top bid", href: `/auction/${lot._id}` }
              : row.kind === "lotReturned" || row.kind === "lotApprovedInSale"
                ? { label: "View listing", href: "/dashboard/listings" }
                : { label: "View lot", href: `/auction/${lot._id}` },
      };
    }
    case "payment": {
      const payment = await ctx.db.get("lotPayments", target.paymentId);
      if (!payment) return removed(snapshotTitle);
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
          : payment.status === "confirmed"
            ? { label: "Collection details", href: "/dashboard/bids" }
            : payment.status === "paid_claimed"
              ? { label: "Payment status", href: "/dashboard/bids" }
              : { label: "Pay now", href: "/dashboard/bids" };
      return { resolution: "current", card, action, pinnedUntilPaid };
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
      return {
        resolution: "current",
        card: { title: auction.title },
        action: {
          label: "View sale",
          href: `/auctions/${String(target.auctionId)}`,
        },
      };
    }
    case "registration":
      return { resolution: "current" };
  }
}
