/**
 * The numbering inputs of Business info → Tax invoices: what they show and
 * what changed.
 */

import type { FunctionReturnType } from "convex/server";

import type { api } from "../../convex/_generated/api";

/** The stored invoicing status. */
export type InvoicingStatus = FunctionReturnType<
  typeof api.admin.invoices.getInvoicingStatus
>;

/** The numbering inputs as typed. */
export interface NumberingFields {
  invoicePrefix: string;
  invoiceNext: string;
  creditPrefix: string;
  creditNext: string;
}

const pad = (next: number) => String(next).padStart(6, "0");

/**
 * The numbering as the inputs show it.
 *
 * @param status - The stored numbering
 * @returns The field text
 */
export function numberingFields(status: InvoicingStatus): NumberingFields {
  return {
    invoicePrefix: status.invoiceNumbering.prefix,
    invoiceNext: pad(status.invoiceNumbering.next),
    creditPrefix: status.creditNoteNumbering.prefix,
    creditNext: pad(status.creditNoteNumbering.next),
  };
}

/**
 * The `updateNumbering` arguments for what was changed. A locked series is
 * left out; a number that isn't one is sent as 0 for the server to refuse.
 *
 * @param status - The stored numbering
 * @param typed - The inputs
 * @returns The arguments, or null when nothing changed
 */
export function numberingChanges(
  status: InvoicingStatus,
  typed: NumberingFields
): {
  invoicePrefix?: string;
  invoiceNext?: number;
  creditPrefix?: string;
  creditNext?: number;
} | null {
  const number = (text: string) =>
    /^\d+$/.test(text.trim()) ? Number(text.trim()) : 0;
  const changes: ReturnType<typeof numberingChanges> = {};
  const { invoiceNumbering: invoice, creditNoteNumbering: credit } = status;
  if (!invoice.locked) {
    const prefix = typed.invoicePrefix.trim().toUpperCase();
    if (prefix !== invoice.prefix) changes.invoicePrefix = prefix;
    const next = number(typed.invoiceNext);
    if (next !== invoice.next) changes.invoiceNext = next;
  }
  if (!credit.locked) {
    const prefix = typed.creditPrefix.trim().toUpperCase();
    if (prefix !== credit.prefix) changes.creditPrefix = prefix;
    const next = number(typed.creditNext);
    if (next !== credit.next) changes.creditNext = next;
  }
  return Object.keys(changes).length > 0 ? changes : null;
}
