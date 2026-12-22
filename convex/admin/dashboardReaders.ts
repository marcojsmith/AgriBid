/**
 * The bounded reads behind the admin Today "Needs you" rows, one per queue.
 * Each reads at most {@link QUEUE_LIMIT} + 1 rows through an index, in the
 * order that puts the oldest first, and returns a summary of ids, counts and
 * timestamps. Nothing here reads or returns bank details, addresses, phone
 * numbers, documents or other personal data. The draft-sales reader also runs
 * the publish checks, within the budgets of `checkDraftReadiness`.
 */

import type { QueryCtx } from "../_generated/server";
import { checkDraftReadiness } from "../auctions/saleBuilder";
import { DAY_MS, startOfSastDay } from "../lib/sastDay";
import { closeOfBusinessDay } from "../lib/businessDays";
import { sastDayEnd } from "../lib/dashboardPeriods";
import {
  QUEUE_LIMIT,
  summariseQueue,
  type QueueItem,
  type QueueKey,
  type QueueSummary,
} from "../lib/dashboardQueues";
import {
  getLotApprovalBusinessDays,
  readProclaimedHolidays,
} from "./platformSettings";

/** One queue's read. */
export type QueueReader = (ctx: QueryCtx, now: number) => Promise<QueueSummary>;

/** A draft sale that should have opened longer ago than this is abandoned. */
const STALE_DRAFT_MS = 7 * DAY_MS;
/** Drafts count once they are due to open within this long. */
const DRAFT_LOOKAHEAD_MS = DAY_MS;
/** Rows read per queue: one past the limit shows that it was reached. */
const READ = QUEUE_LIMIT + 1;

/**
 * Lots waiting for review. Lots with a submission time are timed against the
 * SA business-day deadline (hidden-by-report lots are in lot reports, not
 * here). Lots with no submission time (older rows) are counted too, and said
 * so in `legacyUntimed`, but have no age or deadline.
 *
 * @param ctx - Query context
 * @param now - The clock (ms)
 * @returns The queue row
 */
const lotReview: QueueReader = async (ctx, now) => {
  const [days, proclaimed] = await Promise.all([
    getLotApprovalBusinessDays(ctx),
    readProclaimedHolidays(ctx),
  ]);
  const [timed, legacy] = await Promise.all([
    ctx.db
      .query("lots")
      .withIndex("by_status_and_submittedAt", (q) =>
        q.eq("status", "pending_review").gt("submittedAt", undefined)
      )
      .take(READ),
    ctx.db
      .query("lots")
      .withIndex("by_status_and_submittedAt", (q) =>
        q.eq("status", "pending_review").eq("submittedAt", undefined)
      )
      .take(READ),
  ]);
  // Count what fits under the limit, timed lots first, and report the legacy
  // lots that are in that count (never more than were counted).
  const visibleTimed = timed
    .slice(0, QUEUE_LIMIT)
    .filter((lot) => !lot.hiddenByFlags);
  const visibleLegacy = legacy
    .slice(0, QUEUE_LIMIT)
    .filter((lot) => !lot.hiddenByFlags);
  const timedCounted = visibleTimed.slice(0, QUEUE_LIMIT);
  const legacyCounted = visibleLegacy.slice(
    0,
    QUEUE_LIMIT - timedCounted.length
  );
  const items: QueueItem[] = [
    ...timedCounted.map((lot) => ({
      at: lot.submittedAt,
      dueAt:
        lot.submittedAt === undefined
          ? undefined
          : closeOfBusinessDay(lot.submittedAt, days, proclaimed),
    })),
    ...legacyCounted.map(() => ({})),
  ];
  return summariseQueue("lotReview", items, now, "day", {
    capped:
      timed.length > QUEUE_LIMIT ||
      legacy.length > QUEUE_LIMIT ||
      visibleTimed.length + visibleLegacy.length > QUEUE_LIMIT,
    legacyUntimed: legacyCounted.length,
  });
};

/**
 * Draft sales due to open within 24 hours that are ready to publish. The
 * publish checks run live within a read budget; a draft they could not reach is
 * still counted, and `readinessUnchecked` says so. A draft that fails them is
 * not in `count`; it is reported in `blocked`.
 *
 * @param ctx - Query context
 * @param now - The clock (ms)
 * @returns The queue row
 */
const draftSales: QueueReader = async (ctx, now) => {
  const drafts = await ctx.db
    .query("auctions")
    .withIndex("by_status_startTime", (q) =>
      q
        .eq("status", "draft")
        .gte("startTime", now - STALE_DRAFT_MS)
        .lte("startTime", now + DRAFT_LOOKAHEAD_MS)
    )
    .take(READ);
  const counted = drafts.slice(0, QUEUE_LIMIT);
  const readiness = await checkDraftReadiness(ctx, counted, now);
  const publishable = counted.filter(
    (sale) => readiness.get(sale._id) !== "blocked"
  );
  return summariseQueue(
    "draftSales",
    publishable.map((sale) => ({ at: sale.startTime, dueAt: sale.startTime })),
    now,
    "instant",
    {
      capped: drafts.length > QUEUE_LIMIT,
      readinessUnchecked: [...readiness.values()].includes("unknown"),
      blocked: counted.length - publishable.length,
    }
  );
};

/**
 * Buyer payment claims waiting for the EFT to be checked, oldest claim first.
 *
 * @param ctx - Query context
 * @param now - The clock (ms)
 * @returns The queue row
 */
const buyerPayments: QueueReader = async (ctx, now) => {
  const claims = await ctx.db
    .query("lotPayments")
    .withIndex("by_status_and_paidClaimedAt", (q) =>
      q.eq("status", "paid_claimed")
    )
    .take(READ);
  return summariseQueue(
    "buyerPayments",
    claims.map((payment) => ({ at: payment.paidClaimedAt })),
    now,
    "day"
  );
};

/**
 * Unpaid won lots past their pay-by day (South African calendar, the buyer's
 * rule): a follow-up, apart from claims.
 *
 * @param ctx - Query context
 * @param now - The clock (ms)
 * @returns The queue row
 */
const latePayments: QueueReader = async (ctx, now) => {
  const late = await ctx.db
    .query("lotPayments")
    .withIndex("by_status_and_payBy", (q) =>
      q.eq("status", "awaiting").lt("payBy", startOfSastDay(now))
    )
    .take(READ);
  return summariseQueue(
    "latePayments",
    late.map((payment) => ({ at: payment.payBy, dueAt: payment.payBy })),
    now,
    "day"
  );
};

/**
 * Seller payouts due today or overdue, by the deadline saved when the buyer's
 * payment was confirmed. Later payouts stay in Finance.
 *
 * @param ctx - Query context
 * @param now - The clock (ms)
 * @returns The queue row
 */
const sellerPayouts: QueueReader = async (ctx, now) => {
  const due = await ctx.db
    .query("sellerPayouts")
    .withIndex("by_status_and_dueAt", (q) =>
      q.eq("status", "pending").lte("dueAt", sastDayEnd(now))
    )
    .take(READ);
  return summariseQueue(
    "sellerPayouts",
    due.map((payout) => ({ at: payout.confirmedAt, dueAt: payout.dueAt })),
    now,
    "day"
  );
};

/**
 * Deposits in one waiting state, oldest first by the time shown as their age:
 * the claim time or the refund request time. A row with none of that time
 * is counted separately as untimed, after the timed rows.
 *
 * @param status - The deposit status
 * @returns The reader
 */
function depositsIn(status: "paid_claimed" | "refund_requested"): QueueReader {
  return async (ctx, now) => {
    const [timed, legacy] =
      status === "paid_claimed"
        ? await Promise.all([
            ctx.db
              .query("registrationDeposits")
              .withIndex("by_status_and_paidClaimedAt", (q) =>
                q.eq("status", status).gt("paidClaimedAt", undefined)
              )
              .take(READ),
            ctx.db
              .query("registrationDeposits")
              .withIndex("by_status_and_paidClaimedAt", (q) =>
                q.eq("status", status).eq("paidClaimedAt", undefined)
              )
              .take(READ),
          ])
        : await Promise.all([
            ctx.db
              .query("registrationDeposits")
              .withIndex("by_status_and_refundRequestedAt", (q) =>
                q.eq("status", status).gt("refundRequestedAt", undefined)
              )
              .take(READ),
            ctx.db
              .query("registrationDeposits")
              .withIndex("by_status_and_refundRequestedAt", (q) =>
                q.eq("status", status).eq("refundRequestedAt", undefined)
              )
              .take(READ),
          ]);
    const timedCounted = timed.slice(0, QUEUE_LIMIT);
    const legacyCounted = legacy.slice(0, QUEUE_LIMIT - timedCounted.length);
    return summariseQueue(
      status === "paid_claimed" ? "depositClaims" : "depositRefunds",
      [
        ...timedCounted.map((deposit) => ({
          at:
            status === "paid_claimed"
              ? deposit.paidClaimedAt
              : deposit.refundRequestedAt,
        })),
        ...legacyCounted.map(() => ({})),
      ],
      now,
      "day",
      {
        capped: timed.length + legacy.length > QUEUE_LIMIT,
        legacyUntimed: legacyCounted.length,
      }
    );
  };
}

/**
 * Buyer documents to review, one item per registration however many of its
 * documents are pending. A registration that was never submitted opens no task.
 *
 * @param ctx - Query context
 * @param now - The clock (ms)
 * @returns The queue row
 */
const buyerDocuments: QueueReader = async (ctx, now) => {
  const docs = await ctx.db
    .query("registrationDocuments")
    .withIndex("by_status_and_uploadedAt", (q) => q.eq("status", "pending"))
    .take(READ);
  // Oldest pending upload per registration (rows come oldest first).
  const oldestByUser = new Map<string, number>();
  for (const doc of docs.slice(0, QUEUE_LIMIT)) {
    if (!oldestByUser.has(doc.userId))
      oldestByUser.set(doc.userId, doc.uploadedAt);
  }
  const submitted = await Promise.all(
    [...oldestByUser].map(async ([userId, at]) => {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .unique();
      return profile?.registrationSubmittedAt !== undefined &&
        profile.idType !== undefined
        ? { at }
        : null;
    })
  );
  return summariseQueue(
    "buyerDocuments",
    submitted.filter((item): item is { at: number } => item !== null),
    now,
    "day",
    { capped: docs.length > QUEUE_LIMIT }
  );
};

/**
 * Seller About edits waiting for approval.
 *
 * @param ctx - Query context
 * @param now - The clock (ms)
 * @returns The queue row
 */
const sellerBios: QueueReader = async (ctx, now) => {
  const profiles = await ctx.db
    .query("profiles")
    .withIndex("by_bioStatus_and_bioSubmittedAt", (q) =>
      q.eq("bioStatus", "pending")
    )
    .take(READ);
  return summariseQueue(
    "sellerBios",
    profiles
      .slice(0, QUEUE_LIMIT)
      .filter((profile) => profile.bioPending !== undefined)
      .map((profile) => ({ at: profile.bioSubmittedAt })),
    now,
    "day",
    { capped: profiles.length > QUEUE_LIMIT }
  );
};

/**
 * Pending lot reports. Two reports on one lot count twice.
 *
 * @param ctx - Query context
 * @param now - The clock (ms)
 * @returns The queue row
 */
const lotReports: QueueReader = async (ctx, now) => {
  const flags = await ctx.db
    .query("lotFlags")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .take(READ);
  return summariseQueue(
    "lotReports",
    flags.map((flag) => ({ at: flag.createdAt })),
    now,
    "day"
  );
};

/**
 * Pending reports about sellers.
 *
 * @param ctx - Query context
 * @param now - The clock (ms)
 * @returns The queue row
 */
const sellerReports: QueueReader = async (ctx, now) => {
  const flags = await ctx.db
    .query("profileFlags")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .take(READ);
  return summariseQueue(
    "sellerReports",
    flags.map((flag) => ({ at: flag.createdAt })),
    now,
    "day"
  );
};

/**
 * Open support tickets, aged from when they were opened.
 *
 * @param ctx - Query context
 * @param now - The clock (ms)
 * @returns The queue row
 */
const supportTickets: QueueReader = async (ctx, now) => {
  const tickets = await ctx.db
    .query("supportTickets")
    .withIndex("by_status_createdAt", (q) => q.eq("status", "open"))
    .take(READ);
  return summariseQueue(
    "supportTickets",
    tickets.map((ticket) => ({ at: ticket.createdAt })),
    now,
    "day"
  );
};

/**
 * Transport quote requests nobody has handled yet.
 *
 * @param ctx - Query context
 * @param now - The clock (ms)
 * @returns The queue row
 */
const transportQuotes: QueueReader = async (ctx, now) => {
  const requests = await ctx.db
    .query("transportQuoteRequests")
    .withIndex("by_status_and_createdAt", (q) => q.eq("status", "new"))
    .take(READ);
  return summariseQueue(
    "transportQuotes",
    requests.map((request) => ({ at: request.createdAt })),
    now,
    "day"
  );
};

/** Every queue's read (a test checks it covers every queue key). */
export const QUEUE_READERS: readonly { key: QueueKey; read: QueueReader }[] = [
  { key: "lotReview", read: lotReview },
  { key: "draftSales", read: draftSales },
  { key: "buyerPayments", read: buyerPayments },
  { key: "sellerPayouts", read: sellerPayouts },
  { key: "depositClaims", read: depositsIn("paid_claimed") },
  { key: "depositRefunds", read: depositsIn("refund_requested") },
  { key: "buyerDocuments", read: buyerDocuments },
  { key: "sellerBios", read: sellerBios },
  { key: "lotReports", read: lotReports },
  { key: "sellerReports", read: sellerReports },
  { key: "supportTickets", read: supportTickets },
  { key: "transportQuotes", read: transportQuotes },
  { key: "latePayments", read: latePayments },
];
