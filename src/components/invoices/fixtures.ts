/** Sample tax invoices for tests and fixture frames. */

import type { Id } from "convex/_generated/dataModel";

import type { InvoiceData, InvoiceSummaryData } from "@/lib/invoices";

/** 3 December 2026, noon SAST. */
export const INVOICE_DATE = Date.parse("2026-12-03T12:00:00+02:00");

/**
 * A buyer's premium invoice as the backend returns it.
 *
 * @param overrides - Fields to change
 * @returns The document
 */
export function makeInvoice(overrides: Partial<InvoiceData> = {}): InvoiceData {
  return {
    documentId: "doc_123" as Id<"invoiceDocuments">,
    number: "INV-000123",
    series: "invoice",
    role: "buyer",
    lotId: "lot_14" as Id<"lots">,
    lotNumber: 14,
    issuedAt: INVOICE_DATE,
    total: 55_200,
    status: "issued",
    supplier: {
      legalName: "AgriBid Demo (Pty) Ltd",
      streetAddress: "1 Main Road",
      town: "Paarl",
      postalCode: "7646",
      vatNumber: "4000000000",
      registrationNo: "2019/123456/07",
      email: "info@example.test",
      telephone: "021 000 0000",
    },
    recipient: {
      name: "Karoo Boerdery",
      streetAddress: "2 Farm Lane",
      town: "Beaufort West",
      postalCode: "6970",
      vatNumber: "4111111111",
    },
    lot: { title: "John Deere 1140", lotNumber: 14, saleTitle: "Year End" },
    description: "Buyer's premium (12%) on the purchase of a lot at auction",
    amountExVat: 48_000,
    vatRatePct: 15,
    vat: 7_200,
    paymentReference: "AB-7K2M9Q",
    paidAt: INVOICE_DATE,
    hammerPrice: 400_000,
    creditNotes: [],
    ...overrides,
  };
}

/**
 * A list row.
 *
 * @param overrides - Fields to change
 * @returns The summary
 */
export function makeSummary(
  overrides: Partial<InvoiceSummaryData> = {}
): InvoiceSummaryData {
  return {
    documentId: "doc_123" as Id<"invoiceDocuments">,
    number: "INV-000123",
    series: "invoice",
    role: "buyer",
    lotId: "lot_14" as Id<"lots">,
    lotNumber: 14,
    issuedAt: INVOICE_DATE,
    total: 55_200,
    status: "issued",
    ...overrides,
  };
}

/**
 * A link to another document.
 *
 * @param number - Its number
 * @param total - Including VAT
 * @returns The link
 */
export function makeLink(number: string, total = 9_200) {
  return {
    documentId: `doc_${number}` as Id<"invoiceDocuments">,
    number,
    issuedAt: INVOICE_DATE,
    total,
  };
}
