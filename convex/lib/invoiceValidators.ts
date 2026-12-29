/**
 * Validators shared by the invoice tables and functions (ADR 0068). Imports
 * only `convex/values`, so the schema can use it.
 */

import { v, type Infer } from "convex/values";

export const invoiceSeriesValidator = v.union(
  v.literal("invoice"),
  v.literal("credit_note")
);
export type InvoiceSeries = Infer<typeof invoiceSeriesValidator>;

/** Whose fee the document is for: the buyer's premium or seller commission. */
export const invoiceRoleValidator = v.union(
  v.literal("buyer"),
  v.literal("seller")
);
export type InvoiceRole = Infer<typeof invoiceRoleValidator>;

export const invoiceHoldReasonValidator = v.union(
  v.literal("invoicing_off"),
  v.literal("recipient_name_missing"),
  v.literal("recipient_address_missing"),
  v.literal("recipient_vat_number_missing"),
  v.literal("details_unreadable"),
  v.literal("vat_rate_unknown"),
  v.literal("error")
);
export type InvoiceHoldReason = Infer<typeof invoiceHoldReasonValidator>;

export const creditKindValidator = v.union(
  v.literal("amount"),
  v.literal("cancelled")
);

export const invoiceSupplierValidator = v.object({
  legalName: v.string(),
  streetAddress: v.string(),
  town: v.string(),
  postalCode: v.string(),
  vatNumber: v.string(),
  registrationNo: v.optional(v.string()),
  email: v.optional(v.string()),
  telephone: v.optional(v.string()),
});
export type InvoiceSupplier = Infer<typeof invoiceSupplierValidator>;

export const invoiceRecipientValidator = v.object({
  name: v.string(),
  streetAddress: v.string(),
  town: v.string(),
  postalCode: v.string(),
  vatNumber: v.optional(v.string()),
});
export type InvoiceRecipient = Infer<typeof invoiceRecipientValidator>;

export const invoiceLotValidator = v.object({
  title: v.string(),
  lotNumber: v.optional(v.number()),
  saleTitle: v.optional(v.string()),
});

export const invoiceStatusValidator = v.union(
  v.literal("issued"),
  v.literal("credited_in_part"),
  v.literal("credited"),
  v.literal("replaced")
);
export type InvoiceStatus = Infer<typeof invoiceStatusValidator>;

/** A related document, as a link. */
export const invoiceLinkValidator = v.object({
  documentId: v.id("invoiceDocuments"),
  number: v.string(),
  issuedAt: v.number(),
  total: v.number(),
});

/** One document in a list. */
export const invoiceSummaryValidator = v.object({
  documentId: v.id("invoiceDocuments"),
  number: v.string(),
  series: invoiceSeriesValidator,
  role: invoiceRoleValidator,
  lotId: v.id("lots"),
  lotNumber: v.optional(v.number()),
  issuedAt: v.number(),
  total: v.number(),
  status: invoiceStatusValidator,
  /** The invoice a credit note reduces. */
  credits: v.optional(invoiceLinkValidator),
  replacedBy: v.optional(invoiceLinkValidator),
});

/** Everything printed on one document, plus what is derived about it. */
export const invoiceDocumentValidator = v.object({
  ...invoiceSummaryValidator.fields,
  supplier: invoiceSupplierValidator,
  recipient: invoiceRecipientValidator,
  lot: invoiceLotValidator,
  description: v.string(),
  amountExVat: v.number(),
  vatRatePct: v.number(),
  vat: v.number(),
  paymentReference: v.string(),
  paidAt: v.number(),
  hammerPrice: v.number(),
  netPayout: v.optional(v.number()),
  creditKind: v.optional(creditKindValidator),
  reason: v.optional(v.string()),
  replaces: v.optional(invoiceLinkValidator),
  creditNotes: v.array(invoiceLinkValidator),
});
