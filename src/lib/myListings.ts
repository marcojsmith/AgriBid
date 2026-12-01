/**
 * My listings page rules (mylistings-r1, locked 2026-11-29), kept pure so they
 * can be tested without rendering: which filter opens, how lots group, which
 * pill a row wears, where its action goes and the relist WhatsApp message.
 */

import type { FunctionReturnType } from "convex/server";
import type { api } from "convex/_generated/api";

import { formatRand } from "@/lib/currency";
import { formatSastDate } from "@/lib/dates";
import { whatsappLink } from "@/lib/homeSales";

/** One My listings row from `myListings.listMyLots`. */
export type ListingRow = FunctionReturnType<
  typeof api.myListings.listMyLots
>["rows"][number];

/** Counts from `myListings.getMyListingCounts`. */
export type ListingCounts = FunctionReturnType<
  typeof api.myListings.getMyListingCounts
>;

/** The four filters. */
export const LISTING_FILTERS = ["all", "todo", "progress", "closed"] as const;
/** A filter id. */
export type ListingFilter = (typeof LISTING_FILTERS)[number];

/** The sorts offered once a seller has more than 12 lots. */
export const LISTING_SORTS = ["attention", "newest", "oldest"] as const;
/** A sort id. */
export type ListingSort = (typeof LISTING_SORTS)[number];

/** Search and sort appear once the seller has more lots than this. */
export const DEALER_TOOLS_FROM = 12;
/** Rows shown at first, and added by "Show more". */
export const PAGE_SIZE = 20;

/** Sale details and the decision page are under this path. */
export const LISTINGS_PATH = "/dashboard/listings";

/**
 * The label of a filter.
 *
 * @param filter - The filter
 * @returns Its label
 */
export function filterLabel(filter: ListingFilter): string {
  switch (filter) {
    case "all":
      return "All";
    case "todo":
      return "To do";
    case "progress":
      return "In progress";
    case "closed":
      return "Closed";
  }
}

/**
 * The label of a sort.
 *
 * @param sort - The sort
 * @returns Its label
 */
export function sortLabel(sort: ListingSort): string {
  switch (sort) {
    case "attention":
      return "Needs attention";
    case "newest":
      return "Newest first";
    case "oldest":
      return "Oldest first";
  }
}

/**
 * Reads `?filter=` from the URL.
 *
 * @param raw - The parameter, or null
 * @returns The filter, or null when absent or unknown
 */
export function parseFilter(raw: string | null): ListingFilter | null {
  return LISTING_FILTERS.find((f) => f === raw) ?? null;
}

/**
 * Reads `?sort=` from the URL.
 *
 * @param raw - The parameter, or null
 * @returns The sort ("attention" when absent or unknown)
 */
export function parseSort(raw: string | null): ListingSort {
  return LISTING_SORTS.find((s) => s === raw) ?? "attention";
}

/**
 * The filter that opens when the URL names none: To do when something needs
 * the seller, else In progress, else Closed, else All (owner, 2026-11-29).
 *
 * @param counts - The filter counts
 * @returns The filter
 */
export function defaultFilter(counts: ListingCounts): ListingFilter {
  if (counts.todo > 0) return "todo";
  if (counts.progress > 0) return "progress";
  if (counts.closed > 0) return "closed";
  return "all";
}

/**
 * The count shown with a filter ("1000+" when a status hit the cap).
 *
 * @param counts - The filter counts
 * @param filter - The filter
 * @returns The text
 */
export function filterCount(
  counts: ListingCounts,
  filter: ListingFilter
): string {
  const n = (() => {
    switch (filter) {
      case "all":
        return counts.all;
      case "todo":
        return counts.todo;
      case "progress":
        return counts.progress;
      case "closed":
        return counts.closed;
    }
  })();
  return counts.capped && n >= 1000 ? `${String(n)}+` : String(n);
}

/** The groups rows are shown under, in page order. */
export type ListingGroup =
  | "decision"
  | "not_approved"
  | "draft"
  | "in_sale"
  | "waiting"
  | "approved"
  | "sold"
  | "unsold";

/**
 * The group of a row.
 *
 * @param row - The row
 * @returns Its group
 */
export function groupOf(row: Pick<ListingRow, "status">): ListingGroup {
  switch (row.status) {
    case "under_consideration":
      return "decision";
    case "rejected":
      return "not_approved";
    case "draft":
      return "draft";
    case "assigned":
      return "in_sale";
    case "pending_review":
      return "waiting";
    case "approved":
      return "approved";
    case "sold":
      return "sold";
    case "unsold":
      return "unsold";
  }
}

/**
 * The heading of a group.
 *
 * @param group - The group
 * @returns The heading
 */
export function groupHeading(group: ListingGroup): string {
  switch (group) {
    case "decision":
      return "Your decision";
    case "not_approved":
      return "Not approved";
    case "draft":
      return "Drafts";
    case "in_sale":
      return "In a sale";
    case "waiting":
      return "Waiting for approval";
    case "approved":
      return "Approved";
    case "sold":
      return "Sold";
    case "unsold":
      return "Unsold";
  }
}

/**
 * Splits rows into consecutive groups, keeping the server's order.
 *
 * @param rows - Rows in page order
 * @returns The groups that have rows
 */
export function groupRows(
  rows: readonly ListingRow[]
): { group: ListingGroup; rows: ListingRow[] }[] {
  const out: { group: ListingGroup; rows: ListingRow[] }[] = [];
  for (const row of rows) {
    const group = groupOf(row);
    const last = out.at(-1);
    if (last?.group === group) last.rows.push(row);
    else out.push({ group, rows: [row] });
  }
  return out;
}

/** Where a lot in a sale stands right now. */
export type SaleState = "live" | "scheduled" | "ended";

/**
 * Whether a lot in a sale is open for bids, waiting for its sale to open, or
 * past its close (waiting for the result). A sale still in draft is
 * scheduled.
 *
 * @param row - The row
 * @param now - Current time (ms)
 * @returns The state
 */
export function saleStateOf(
  row: Pick<ListingRow, "auctionStatus" | "opensAt" | "closesAt">,
  now: number
): SaleState {
  if (row.auctionStatus !== "published") {
    return row.auctionStatus === "closed" ? "ended" : "scheduled";
  }
  if (row.opensAt !== undefined && now < row.opensAt) return "scheduled";
  if (row.closesAt !== undefined && now >= row.closesAt) return "ended";
  return "live";
}

/** The pill a row wears, described without React so it can be tested. */
export interface RowPill {
  kind:
    | "consideration"
    | "not_approved"
    | "draft"
    | "reserve"
    | "scheduled"
    | "closed"
    | "waiting"
    | "approved"
    | "buyer_paid"
    | "payment_checking"
    | "awaiting_payment"
    | "sold"
    | "unsold";
  label: string;
}

/**
 * The pill of a sold lot: where the buyer's payment stands.
 *
 * @param row - The sold lot
 * @returns The pill
 */
function soldPill(row: Pick<ListingRow, "payment">): RowPill {
  switch (row.payment?.status) {
    case "confirmed":
      return { kind: "buyer_paid", label: "Buyer paid" };
    case "paid_claimed":
      return { kind: "payment_checking", label: "Payment being checked" };
    case "awaiting":
      return { kind: "awaiting_payment", label: "Awaiting buyer payment" };
    case "none":
    case undefined:
      return { kind: "sold", label: "Sold" };
  }
}

/**
 * The pill of a row. Under a group heading the heading already says the
 * status, so only rows whose pill adds something wear one there (the
 * mockup's grouped view); in a flat list (search, sort, many lots, just sent)
 * every row wears one.
 *
 * @param row - The row
 * @param now - Current time (ms)
 * @param flat - Whether rows are shown without group headings
 * @returns The pill, or null
 */
export function rowPill(
  row: ListingRow,
  now: number,
  flat: boolean
): RowPill | null {
  switch (row.status) {
    case "under_consideration":
      return { kind: "consideration", label: "Under consideration" };
    case "rejected":
      return flat ? { kind: "not_approved", label: "Not approved" } : null;
    case "draft":
      return flat ? { kind: "draft", label: "Draft" } : null;
    case "assigned": {
      const state = saleStateOf(row, now);
      if (state === "scheduled")
        return { kind: "scheduled", label: "Scheduled" };
      if (state === "ended") return { kind: "closed", label: "Bidding closed" };
      return { kind: "reserve", label: "" };
    }
    case "pending_review":
      return flat ? { kind: "waiting", label: "Waiting for approval" } : null;
    case "approved":
      return flat ? { kind: "approved", label: "Approved" } : null;
    case "sold":
      return soldPill(row);
    case "unsold":
      return flat ? { kind: "unsold", label: "Unsold" } : null;
  }
}

/**
 * The line under a draft's title: "2 of 8 photos · Saved Mon 23 Nov, 18:05".
 * The saved time shows only when the lot records it (older drafts don't).
 *
 * @param row - The draft
 * @param minPhotos - The admin's photo minimum
 * @returns The line
 */
export function draftLine(
  row: Pick<ListingRow, "photoCount" | "savedAt">,
  minPhotos: number
): string {
  const photos =
    row.photoCount > minPhotos
      ? `${String(row.photoCount)} photos`
      : `${String(row.photoCount)} of ${String(minPhotos)} photos`;
  return row.savedAt === undefined
    ? photos
    : `${photos} · Saved ${formatSastDate(row.savedAt)}`;
}

/**
 * Where "Continue" takes a draft: straight to the Sell wizard's Review step
 * when it has every photo (Review shows the seller-details gate and opens the
 * step that fixes any refusal), otherwise to the wizard to finish it.
 *
 * @param row - The draft
 * @param minPhotos - The admin's photo minimum
 * @returns The URL
 */
export function continueHref(
  row: Pick<ListingRow, "lotId" | "photoCount">,
  minPhotos: number
): string {
  return row.photoCount >= minPhotos
    ? `/sell?edit=${row.lotId}&step=4`
    : `/sell?edit=${row.lotId}`;
}

/**
 * The line under a lot waiting for approval: "Opening bid R 400 000 ·
 * Reserve R 450 000" (or "No reserve").
 *
 * @param row - The row
 * @returns The line
 */
export function priceLine(
  row: Pick<ListingRow, "startingPrice" | "reservePrice">
): string {
  const reserve =
    row.reservePrice > 0
      ? `Reserve ${formatRand(row.reservePrice)}`
      : "No reserve";
  return `Opening bid ${formatRand(row.startingPrice)} · ${reserve}`;
}

/**
 * The sale line under a title: "Lot 2 · Year End Auction", or just the sale.
 *
 * @param row - The row
 * @returns The line, or null when the lot is in no sale
 */
export function saleLine(
  row: Pick<ListingRow, "lotNumber" | "auctionTitle">
): string | null {
  if (row.auctionTitle === undefined) return null;
  return row.lotNumber === undefined
    ? row.auctionTitle
    : `Lot ${String(row.lotNumber)} · ${row.auctionTitle}`;
}

/**
 * The WhatsApp message that asks AgriBid to relist an unsold lot, carrying
 * the lot reference only (owner, 2026-11-29).
 *
 * @param row - The unsold lot
 * @returns The message
 */
export function relistMessage(
  row: Pick<ListingRow, "lotId" | "title" | "lotNumber" | "auctionTitle">
): string {
  const where = saleLine(row);
  // Unsold settlement clears the sale and lot number, so the lot id is the one
  // reference that tells two machines with the same title apart.
  return `Hi AgriBid, please relist my ${row.title}${where ? ` (${where})` : ""} in the next suitable sale. Ref ${row.lotId}`;
}

/**
 * The relist link: the AgriBid WhatsApp number from Admin → Business info
 * with the message prefilled. Undefined when no number is set, so the page
 * hides the action (never an invented number).
 *
 * @param whatsapp - The configured number, if any
 * @param row - The unsold lot
 * @returns The wa.me link, or undefined
 */
export function relistHref(
  whatsapp: string | null | undefined,
  row: Pick<ListingRow, "lotId" | "title" | "lotNumber" | "auctionTitle">
): string | undefined {
  const base = whatsappLink(whatsapp);
  return base
    ? `${base}?text=${encodeURIComponent(relistMessage(row))}`
    : undefined;
}

const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/**
 * Reads a `datetime-local` value as South African time (UTC+2, no daylight
 * saving), whatever the device's time zone.
 *
 * @param value - "YYYY-MM-DDTHH:mm"
 * @returns Epoch ms, or null when unreadable
 */
export function sastInputToMs(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const utc = Date.UTC(y, mo - 1, d, h, mi);
  const back = new Date(utc);
  // Reject dates and times that roll over (31 Feb, 25:00).
  if (
    back.getUTCDate() !== d ||
    back.getUTCMonth() !== mo - 1 ||
    back.getUTCHours() !== h ||
    back.getUTCMinutes() !== mi
  ) {
    return null;
  }
  return utc - SAST_OFFSET_MS;
}

/**
 * Formats epoch ms as a `datetime-local` value in South African time.
 *
 * @param ms - Epoch ms
 * @returns "YYYY-MM-DDTHH:mm"
 */
export function msToSastInput(ms: number): string {
  const d = new Date(ms + SAST_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(d.getUTCFullYear())}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
