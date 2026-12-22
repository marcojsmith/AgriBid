/**
 * Pure rules for the admin Today "Needs you" rows: how a queue is summarised,
 * how the rows are ordered, and how a failed read is kept apart from a known
 * zero. No database access, so the maths is tested at the boundaries.
 */

import { sastDayIndex } from "./sastDay";

/** Reads stop here; a queue that reaches it shows "500+". */
export const QUEUE_LIMIT = 500;

/** Every Today queue. */
export const QUEUE_KEYS = [
  "lotReview",
  "draftSales",
  "buyerPayments",
  "sellerPayouts",
  "depositClaims",
  "depositRefunds",
  "buyerDocuments",
  "sellerBios",
  "lotReports",
  "sellerReports",
  "supportTickets",
  "transportQuotes",
  "latePayments",
] as const;

/** The name of a Today queue. */
export type QueueKey = (typeof QUEUE_KEYS)[number];

/** One "Needs you" row. Ids, counts and timestamps only. */
export interface QueueSummary {
  key: QueueKey;
  /** How many items are waiting, at most {@link QUEUE_LIMIT}. */
  count: number;
  /** True when the count reached the read limit ("500+"). */
  capped: boolean;
  /** When the oldest item entered the queue, or null when none has a time. */
  oldestAt: number | null;
  /** The earliest deadline among the items, or null for queues with none. */
  oldestDueAt: number | null;
  /** Items past their deadline. */
  overdueCount: number;
  /** Items due on today's SAST date and not yet overdue. */
  dueTodayCount: number;
  /** Counted legacy items without the queue's age timestamp. */
  legacyUntimed?: number;
  /** Draft sales only: true when a counted draft was not publish-checked. */
  readinessUnchecked?: boolean;
  /** Draft sales only: drafts that fail the publish checks, not in `count`. */
  blocked?: number;
}

/** What one queue item contributes. */
export interface QueueItem {
  /** When it entered the queue. */
  at?: number;
  /** Its deadline, for queues that have one. */
  dueAt?: number;
}

/**
 * How a deadline is compared with now: "instant" is overdue the moment it
 * passes (a sale's opening); "day" is overdue from the day after, by the SAST
 * calendar day (a lot review closes at the end of its day, a payout and a
 * buyer's payment are due on their day).
 */
export type DueRule = "instant" | "day";

/** Fields a queue adds beyond the common summary. */
export interface QueueOptions {
  /** Force `capped` when the rows behind the items were cut off. */
  capped?: boolean;
  legacyUntimed?: number;
  readinessUnchecked?: boolean;
  blocked?: number;
}

/**
 * Summarises one queue's items.
 *
 * @param key - The queue
 * @param items - Items read, at most one more than the limit
 * @param now - The clock (ms)
 * @param rule - How deadlines compare with now
 * @param options - Extra fields for this queue
 * @returns The row
 */
export function summariseQueue(
  key: QueueKey,
  items: readonly QueueItem[],
  now: number,
  rule: DueRule,
  options: QueueOptions = {}
): QueueSummary {
  const rows = items.slice(0, QUEUE_LIMIT);
  const today = sastDayIndex(now);
  let oldestAt: number | null = null;
  let oldestDueAt: number | null = null;
  let overdueCount = 0;
  let dueTodayCount = 0;
  for (const { at, dueAt } of rows) {
    if (at !== undefined && (oldestAt === null || at < oldestAt)) oldestAt = at;
    if (dueAt === undefined) continue;
    if (oldestDueAt === null || dueAt < oldestDueAt) oldestDueAt = dueAt;
    const dueDay = sastDayIndex(dueAt);
    const overdue = rule === "instant" ? dueAt < now : dueDay < today;
    if (overdue) overdueCount++;
    else if (dueDay === today) dueTodayCount++;
  }
  return {
    key,
    count: rows.length,
    capped: items.length > QUEUE_LIMIT || options.capped === true,
    oldestAt,
    oldestDueAt,
    overdueCount,
    dueTodayCount,
    ...(options.legacyUntimed !== undefined && {
      legacyUntimed: options.legacyUntimed,
    }),
    ...(options.readinessUnchecked !== undefined && {
      readinessUnchecked: options.readinessUnchecked,
    }),
    ...(options.blocked !== undefined &&
      options.blocked > 0 && { blocked: options.blocked }),
  };
}

/**
 * The order of waiting work: reports and claimed buyer payments first (the
 * owner's recommendation), then refunds, deposit checks, documents, support
 * and bios, then the rest. Overdue and due-today queues come before this.
 */
const WAITING_ORDER: readonly QueueKey[] = [
  "lotReports",
  "buyerPayments",
  "depositRefunds",
  "depositClaims",
  "buyerDocuments",
  "supportTickets",
  "sellerBios",
  "sellerReports",
  "transportQuotes",
  "lotReview",
  "draftSales",
  "sellerPayouts",
  "latePayments",
];

/**
 * Band of a row: 0 overdue, 1 due today, 2 waiting, 3 known zero. A row with
 * blocked drafts is at least due today: they open within a day or are late.
 *
 * @param queue - The row
 * @returns The band
 */
function band(queue: QueueSummary): number {
  if (queue.count === 0 && !queue.capped && !queue.blocked) return 3;
  if (queue.overdueCount > 0) return 0;
  if (queue.dueTodayCount > 0 || queue.blocked) return 1;
  return 2;
}

/**
 * Orders the rows: overdue work by oldest deadline, then work due today by
 * oldest deadline, then waiting work in the agreed order, then known zeros.
 *
 * @param queues - The rows
 * @returns A new, ordered list
 */
export function sortQueues(queues: readonly QueueSummary[]): QueueSummary[] {
  return [...queues].sort((a, b) => {
    const byBand = band(a) - band(b);
    if (byBand !== 0) return byBand;
    if (band(a) <= 1) {
      const aDue = a.oldestDueAt ?? Number.POSITIVE_INFINITY;
      const bDue = b.oldestDueAt ?? Number.POSITIVE_INFINITY;
      if (aDue !== bDue) return aDue < bDue ? -1 : 1;
    }
    return WAITING_ORDER.indexOf(a.key) - WAITING_ORDER.indexOf(b.key);
  });
}

/**
 * Runs one queue's read. A failed read gives null, so the row is left out and
 * an unavailable count can never be mistaken for a known zero.
 *
 * @param key - The queue, for the log
 * @param read - The read
 * @returns The row, or null when the read failed
 */
export async function readQueueSafely(
  key: QueueKey,
  read: () => Promise<QueueSummary>
): Promise<QueueSummary | null> {
  try {
    return await read();
  } catch (error) {
    console.warn(`Admin Today: the ${key} count is unavailable`, error);
    return null;
  }
}
