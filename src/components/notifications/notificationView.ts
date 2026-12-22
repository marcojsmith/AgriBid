import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../convex/_generated/api";

/** One row of `api.notifications.listInbox`. */
export type InboxRow = FunctionReturnType<
  typeof api.notifications.listInbox
>["page"][number];

/** How a row's action is drawn. The list decides from the act-now rank. */
export type RowEmphasis = "filled" | "outline" | "link" | "none";

const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const LAST_VISIT_KEY = "agribid.inbox.lastVisit";
/** A visit older than this is worth a "since" divider. */
const MIN_VISIT_AGE_MS = 6 * 60 * 60 * 1000;

/** The parts of `Storage` the last-visit helpers need. */
export type VisitStorage = Pick<Storage, "getItem" | "setItem">;

const WITHDRAWN_TITLE = "Notice unavailable";
const WITHDRAWN_MESSAGE = "This notice is no longer available.";
/** The fact line of a notice whose lot has gone; its date and title stay. */
const REMOVED_FACT = "Lot no longer available";

const ACT_NOW_LABELS = [
  "Review lot",
  "Check payment",
  "Review refund",
  "Review bio",
] as const;

const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Johannesburg",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const dayFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Johannesburg",
  weekday: "short",
  day: "numeric",
  month: "short",
});

/**
 * The epoch ms of midnight in SAST (UTC+2, no DST) for the day containing `ms`.
 *
 * @param ms - An epoch time in milliseconds
 * @returns The epoch ms of SAST midnight
 */
export function sastDayStart(ms: number): number {
  return Math.floor((ms + SAST_OFFSET_MS) / DAY_MS) * DAY_MS - SAST_OFFSET_MS;
}

/** Rows split into the two groups the inbox shows. */
export interface GroupedRows {
  /** Rows from the SAST day of `now`, pinned ones first. */
  today: InboxRow[];
  /** Every older row, in server order. */
  earlier: InboxRow[];
}

/**
 * Splits inbox rows into today and earlier. Server order (newest first) is
 * kept inside each group. Rows pinned until paid go to the front of Today
 * whatever their `createdAt`, so an unpaid payment from an earlier day still
 * shows first. Read state never reorders a row.
 *
 * @param rows - Inbox rows, newest first
 * @param now - The current time in epoch ms
 * @returns The two groups
 */
export function groupInboxRows(rows: InboxRow[], now: number): GroupedRows {
  const todayStart = sastDayStart(now);
  const pinned: InboxRow[] = [];
  const today: InboxRow[] = [];
  const earlier: InboxRow[] = [];
  for (const row of rows) {
    if (row.pinnedUntilPaid === true) pinned.push(row);
    else if (row.createdAt >= todayStart) today.push(row);
    else earlier.push(row);
  }
  return { today: [...pinned, ...today], earlier };
}

/**
 * Keeps the first row for each `_id`, in order. Pages can overlap when the
 * server's cursor repeats a row, and a repeated row would break React keys.
 *
 * @param rows - Inbox rows, across every loaded page
 * @returns The rows with each `_id` once
 */
export function uniqueRowsById(rows: InboxRow[]): InboxRow[] {
  const seen = new Set<InboxRow["_id"]>();
  const unique: InboxRow[] = [];
  for (const row of rows) {
    if (seen.has(row._id)) continue;
    seen.add(row._id);
    unique.push(row);
  }
  return unique;
}

/** Rank by kind for the rows that ask for a decision or a look. */
const KIND_RANKS: Readonly<Partial<Record<string, number>>> = {
  outbid: 1,
  reserveDecisionNeeded: 2,
  lotReturned: 3,
};

const isActNowLabel = (
  label: string
): label is (typeof ACT_NOW_LABELS)[number] =>
  ACT_NOW_LABELS.some((known) => known === label);

/**
 * How urgently a row asks for action: lower is sooner, `null` when the row is
 * view-only.
 *
 * @param row - An inbox row
 * @returns 0 (pay now) to 4 (review), or null
 */
export function actNowRank(row: InboxRow): number | null {
  // A row whose target is gone is only a notice, whatever its kind says.
  if (row.resolution === "removed" || row.resolution === "withdrawn") {
    return null;
  }
  const label = row.action?.label;
  if (label === "Pay now") return 0;
  const kindRank = KIND_RANKS[row.kind ?? ""];
  if (kindRank !== undefined) return kindRank;
  return label !== undefined && isActNowLabel(label) ? 4 : null;
}

/**
 * How a row's action is drawn, given the row chosen for the one filled button.
 *
 * @param row - An inbox row
 * @param emphasizedId - The `_id` of the row with the filled button, or null
 * @returns `filled` for that row, `outline` for other act-now rows, `link` for
 * view-only actions, and `none` when there is no action to draw
 */
export function emphasisFor(
  row: InboxRow,
  emphasizedId: InboxRow["_id"] | null
): RowEmphasis {
  if (row.action === undefined || row.resolution === "withdrawn") return "none";
  if (row._id === emphasizedId) return "filled";
  return actNowRank(row) === null ? "link" : "outline";
}

/**
 * Finds the row to emphasise: the one with the lowest act-now rank, the
 * first in list order on a tie.
 *
 * @param rows - Inbox rows
 * @returns The row's `_id`, or null when no row needs action
 */
export function emphasizedRowId(rows: InboxRow[]): InboxRow["_id"] | null {
  let bestId: InboxRow["_id"] | null = null;
  let bestRank = Infinity;
  for (const row of rows) {
    // A row with nowhere to go has no button to fill.
    if (row.action === undefined && row.link === undefined) continue;
    const rank = actNowRank(row);
    if (rank !== null && rank < bestRank) {
      bestRank = rank;
      bestId = row._id;
    }
  }
  return bestId;
}

/**
 * Where a row opens. A withdrawn row goes nowhere.
 *
 * @param row - An inbox row
 * @returns The action href, else the link, else undefined
 */
export function rowHref(row: InboxRow): string | undefined {
  return row.resolution === "withdrawn"
    ? undefined
    : (row.action?.href ?? row.link);
}

/**
 * The row's title. A withdrawn row never shows its stored title.
 *
 * @param row - An inbox row
 * @returns The title to display
 */
export function rowTitle(row: InboxRow): string {
  return row.resolution === "withdrawn" ? WITHDRAWN_TITLE : row.title;
}

/**
 * The line naming the row's object (lot, sale, payout), when there is one.
 * A withdrawn row has none.
 *
 * @param row - An inbox row
 * @returns The snapshot title, or undefined
 */
export function rowObjectLabel(row: InboxRow): string | undefined {
  return row.resolution === "withdrawn" ? undefined : row.card?.title;
}

/**
 * The row's fact line: its message, or the generic line for a withdrawn row.
 *
 * @param row - An inbox row
 * @returns The fact line, or undefined when there is nothing to show
 */
export function rowFactLine(row: InboxRow): string | undefined {
  if (row.resolution === "withdrawn") return WITHDRAWN_MESSAGE;
  if (row.resolution === "removed") return REMOVED_FACT;
  return row.message.trim() || undefined;
}

/**
 * The accessible name of a row's action button, so that two "View listing"
 * buttons in one list are told apart.
 *
 * @param row - An inbox row
 * @returns The label, followed by the object when there is one
 */
export function actionAccessibleName(row: InboxRow): string {
  const label = row.action?.label ?? "";
  const object = rowObjectLabel(row);
  return object ? `${label}: ${object}` : label;
}

/**
 * Formats a row's time in SAST: the time on the same day as `now`, otherwise
 * the weekday, day and short month.
 *
 * @param ms - The row's time in epoch ms
 * @param now - The current time in epoch ms
 * @returns `HH:mm` or `Tue 24 Nov`
 */
export function formatRowTime(ms: number, now: number): string {
  return sastDayStart(ms) === sastDayStart(now)
    ? timeFormatter.format(ms)
    : dayFormatter.format(ms);
}

/**
 * Reads the time of the last inbox visit.
 *
 * @param storage - The browser storage
 * @returns The visit time in epoch ms, or null when unset or unreadable
 */
export function readLastVisit(storage: VisitStorage): number | null {
  try {
    const raw = storage.getItem(LAST_VISIT_KEY);
    const value = raw === null || raw.trim() === "" ? Number.NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Records the time of an inbox visit. Does nothing when storage fails.
 *
 * @param storage - The browser storage
 * @param ms - The visit time in epoch ms
 */
export function writeLastVisit(storage: VisitStorage, ms: number): void {
  try {
    storage.setItem(LAST_VISIT_KEY, String(Math.floor(ms)));
  } catch {
    // Storage can be full or blocked; the divider is optional.
  }
}

/**
 * The browser's local storage, or null when the browser blocks access to it.
 *
 * @returns The storage, or null
 */
export function safeLocalStorage(): VisitStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The label for the divider above rows that arrived since the last visit.
 *
 * @param lastVisit - The last visit time in epoch ms, or null
 * @param now - The current time in epoch ms
 * @returns `since Tue 24 Nov` once the visit is six hours old, else null
 */
export function sinceLabel(
  lastVisit: number | null,
  now: number
): string | null {
  if (lastVisit === null || now - lastVisit < MIN_VISIT_AGE_MS) return null;
  return `since ${dayFormatter.format(lastVisit)}`;
}
