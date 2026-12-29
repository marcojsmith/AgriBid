/**
 * Words and figures for the tax invoice screens (ADR 0068). Every amount is the
 * stored one; nothing here recalculates a fee.
 */

import type { FunctionReturnType } from "convex/server";

import type { api } from "../../convex/_generated/api";
import { formatCurrency, formatRandCents } from "./currency";
import { formatSastLongDay } from "./dates";

/** One document as printed. */
export type InvoiceData = NonNullable<
  FunctionReturnType<typeof api.invoices.getMyDocument>
>;
/** A document in a list. */
export type InvoiceSummaryData = NonNullable<
  FunctionReturnType<typeof api.invoices.getMyLotDocuments>
>["documents"][number];
/** Why an invoice is waiting. */
export type HoldReason = NonNullable<
  NonNullable<
    FunctionReturnType<typeof api.invoices.getMyLotDocuments>
  >["waiting"]
>["reason"];

/** The user's invoice details form. */
export const INVOICE_DETAILS_PATH = "/account/invoice-details";
/** The admin's invoice list. */
export const ADMIN_INVOICES_PATH = "/admin/finance?tab=invoices";

/**
 * The user's page for one document.
 *
 * @param documentId - The document
 * @returns The path
 */
export function invoicePath(documentId: string): string {
  return `/dashboard/invoices/${documentId}`;
}

/**
 * The admin's page for one document.
 *
 * @param documentId - The document
 * @returns The path
 */
export function adminInvoicePath(documentId: string): string {
  return `/admin/finance/invoices/${documentId}`;
}

/**
 * "Tax invoice" or "Credit note".
 *
 * @param series - The series
 * @returns The title
 */
export function documentTitle(series: InvoiceData["series"]): string {
  return series === "credit_note" ? "Credit note" : "Tax invoice";
}

/** The pill of a document. */
export interface InvoiceBadge {
  label: string;
  tone: "ok" | "warn" | "passed";
}

/**
 * The pill on the document page.
 *
 * @param doc - Series and status
 * @returns Label and tone
 */
export function documentBadge(
  doc: Pick<InvoiceData, "series" | "status">
): InvoiceBadge {
  if (doc.series === "credit_note") return { label: "Credit", tone: "passed" };
  switch (doc.status) {
    case "issued":
      return { label: "Paid", tone: "ok" };
    case "credited_in_part":
      return { label: "Credited in part", tone: "warn" };
    case "credited":
      return { label: "Credited", tone: "passed" };
    case "replaced":
      return { label: "Replaced", tone: "passed" };
  }
}

/**
 * The status in the admin list.
 *
 * @param row - The document
 * @returns Label and tone
 */
export function listBadge(row: InvoiceSummaryData): InvoiceBadge {
  if (row.series === "credit_note") {
    return { label: "Credit note", tone: "passed" };
  }
  if (row.status === "issued") return { label: "Issued", tone: "ok" };
  if (row.status === "replaced" && row.replacedBy) {
    return { label: `Replaced by ${row.replacedBy.number}`, tone: "passed" };
  }
  return documentBadge(row);
}

/**
 * A list amount: credit notes are stored positive and shown with a minus.
 *
 * @param series - The series
 * @param total - Including VAT
 * @returns The text
 */
export function listAmount(
  series: InvoiceData["series"],
  total: number
): string {
  return series === "credit_note"
    ? `− ${formatCurrency(total)}`
    : formatCurrency(total);
}

/** "Buyer" or "Seller". */
export const ROLE_LABEL: Record<InvoiceData["role"], string> = {
  buyer: "Buyer",
  seller: "Seller",
};

/**
 * "Lot 14 · Title · Sale name".
 *
 * @param lot - The snapshot
 * @returns The line
 */
export function lotLine(lot: InvoiceData["lot"]): string {
  return [
    lot.lotNumber === undefined ? undefined : `Lot ${String(lot.lotNumber)}`,
    lot.title,
    lot.saleTitle,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * An address on one line.
 *
 * @param party - Supplier or recipient
 * @param party.streetAddress - Street
 * @param party.town - Town
 * @param party.postalCode - Postal code
 * @returns "Street, Town, Code"
 */
export function addressLine(party: {
  streetAddress: string;
  town: string;
  postalCode: string;
}): string {
  return [party.streetAddress, party.town, party.postalCode].join(", ");
}

/**
 * The sentence under the totals: how it was paid, or why it was credited.
 *
 * @param doc - The document
 * @returns The sentence
 */
export function paidLine(doc: InvoiceData): string {
  if (doc.series === "credit_note") return `Reason: ${doc.reason ?? ""}`;
  return doc.role === "buyer"
    ? `Paid with lot payment ${doc.paymentReference} on ${formatSastLongDay(doc.paidAt)}`
    : `Deducted from your payout on lot payment ${doc.paymentReference}`;
}

/**
 * The muted note at the foot of a document.
 *
 * @param doc - The document
 * @returns The note
 */
export function footNote(doc: InvoiceData): string {
  if (doc.series === "credit_note") {
    return doc.credits
      ? `This reduces tax invoice ${doc.credits.number}. The invoice itself is unchanged.`
      : "The invoice itself is unchanged.";
  }
  const hammer = formatRandCents(doc.hammerPrice);
  if (doc.role === "buyer") {
    return `The hammer price (${hammer}) is collected for the seller. It is not AgriBid's supply and is not on this invoice.`;
  }
  if (doc.netPayout === undefined) return `Hammer price ${hammer}.`;
  // Only claim the subtraction when it is exact to the cent.
  const exact =
    Math.round(doc.hammerPrice * 100) - Math.round(doc.total * 100) ===
    Math.round(doc.netPayout * 100);
  const net = formatCurrency(doc.netPayout);
  return exact
    ? `Hammer price ${formatCurrency(doc.hammerPrice)} less this invoice = net payout ${net}.`
    : `Hammer price ${formatCurrency(doc.hammerPrice)}. Net payout ${net}.`;
}

/** Hold reasons the recipient can fix on the invoice details form. */
const USER_FIXABLE: Partial<Record<HoldReason, string>> = {
  recipient_name_missing:
    "We need your registered name before we can issue it.",
  recipient_address_missing: "We need your address before we can issue it.",
  recipient_vat_number_missing:
    "We need your VAT number before we can issue it.",
  details_unreadable:
    "We can't read your saved details. Please enter them again.",
};

/**
 * What the recipient can do about a held invoice.
 *
 * @param reason - Why it is waiting
 * @returns The sentence, or null when there is nothing for them to do
 */
export function userHoldText(reason: HoldReason): string | null {
  return USER_FIXABLE[reason] ?? null;
}

/** Why an invoice waits, for the admin. */
export const ADMIN_HOLD_TEXT: Record<HoldReason, string> = {
  invoicing_off: "Invoicing is off",
  recipient_name_missing: "Recipient name missing",
  recipient_address_missing: "Recipient address missing",
  recipient_vat_number_missing: "Recipient VAT number missing",
  details_unreadable: "Recipient details can't be read",
  vat_rate_unknown: "VAT rate of this older payment can't be established",
  error: "Could not be issued. Check the payout record.",
};

/**
 * A South African VAT number with spaces removed, or null unless it is 10
 * digits starting with 4.
 *
 * @param value - As typed
 * @returns The digits, or null
 */
export function cleanVatNumber(value: string): string | null {
  const digits = value.replace(/\s+/g, "");
  return /^4\d{9}$/.test(digits) ? digits : null;
}

/**
 * Reads a rand amount to the cent: "8000", "8 000,50" or "R 8000.50".
 *
 * @param text - As typed
 * @returns The amount, or null unless it is above zero with at most two decimals
 */
export function parseCreditAmount(text: string): number | null {
  const clean = text.trim().replace(/^R/i, "").replace(/\s/g, "");
  if (!/^\d+([.,]\d{1,2})?$/.test(clean)) return null;
  const amount = Number(clean.replace(",", "."));
  return amount > 0 ? amount : null;
}
