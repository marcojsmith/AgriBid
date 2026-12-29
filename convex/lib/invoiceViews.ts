/**
 * Reading invoice documents: the stored snapshot plus what related documents
 * say about it (ADR 0068).
 */

import type { Infer } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { decryptPII } from "./encryption";
import type {
  InvoiceRecipient,
  InvoiceStatus,
  invoiceDocumentValidator,
  invoiceLinkValidator,
  invoiceSummaryValidator,
} from "./invoiceValidators";
import { toCents } from "./money";

/** Credit notes one invoice can have; further ones are refused. */
export const MAX_CREDIT_NOTES = 50;

type Link = Infer<typeof invoiceLinkValidator>;
export type InvoiceSummary = Infer<typeof invoiceSummaryValidator>;
export type InvoiceView = Infer<typeof invoiceDocumentValidator>;

/**
 * A document as a link.
 *
 * @param doc - The document
 * @returns The link
 */
function linkOf(doc: Doc<"invoiceDocuments">): Link {
  return {
    documentId: doc._id,
    number: doc.number,
    issuedAt: doc.issuedAt,
    total: doc.total,
  };
}

/**
 * What the other documents say about an invoice. A credit note is always
 * "issued".
 *
 * @param ctx - Query or mutation context
 * @param doc - The document
 * @returns Its credit notes, replacement and status
 */
export async function relatedTo(
  ctx: QueryCtx,
  doc: Doc<"invoiceDocuments">
): Promise<{
  creditNotes: Doc<"invoiceDocuments">[];
  replacedBy: Doc<"invoiceDocuments"> | null;
  status: InvoiceStatus;
}> {
  if (doc.series === "credit_note") {
    return { creditNotes: [], replacedBy: null, status: "issued" };
  }
  const [creditNotes, replacedBy] = await Promise.all([
    ctx.db
      .query("invoiceDocuments")
      .withIndex("by_creditsId", (q) => q.eq("creditsId", doc._id))
      .take(MAX_CREDIT_NOTES),
    ctx.db
      .query("invoiceDocuments")
      .withIndex("by_replacesId", (q) => q.eq("replacesId", doc._id))
      .first(),
  ]);
  const credited = creditNotes.reduce((sum, n) => sum + toCents(n.total), 0);
  const status: InvoiceStatus = replacedBy
    ? "replaced"
    : credited === 0
      ? "issued"
      : credited >= toCents(doc.total)
        ? "credited"
        : "credited_in_part";
  return { creditNotes, replacedBy, status };
}

/**
 * The stored recipient of a document.
 *
 * @param doc - The document
 * @returns The recipient
 * @throws Error when it cannot be decrypted
 */
export async function recipientOf(
  doc: Doc<"invoiceDocuments">
): Promise<InvoiceRecipient> {
  return JSON.parse(
    (await decryptPII(doc.recipient)) ?? ""
  ) as InvoiceRecipient;
}

/**
 * A list row.
 *
 * @param ctx - Query context
 * @param doc - The document
 * @returns The summary
 */
export async function summaryOf(
  ctx: QueryCtx,
  doc: Doc<"invoiceDocuments">
): Promise<InvoiceSummary> {
  const [{ replacedBy, status }, credits] = await Promise.all([
    relatedTo(ctx, doc),
    doc.creditsId ? ctx.db.get("invoiceDocuments", doc.creditsId) : null,
  ]);
  return {
    documentId: doc._id,
    number: doc.number,
    series: doc.series,
    role: doc.role,
    lotId: doc.lotId,
    ...(doc.lot.lotNumber !== undefined && { lotNumber: doc.lot.lotNumber }),
    issuedAt: doc.issuedAt,
    total: doc.total,
    status,
    ...(credits && { credits: linkOf(credits) }),
    ...(replacedBy && { replacedBy: linkOf(replacedBy) }),
  };
}

/**
 * The whole document, for a reader already allowed to see it.
 *
 * @param ctx - Query context
 * @param doc - The document
 * @returns The view
 */
export async function viewOf(
  ctx: QueryCtx,
  doc: Doc<"invoiceDocuments">
): Promise<InvoiceView> {
  const [summary, { creditNotes }, recipient, replaces] = await Promise.all([
    summaryOf(ctx, doc),
    relatedTo(ctx, doc),
    recipientOf(doc),
    doc.replacesId ? ctx.db.get("invoiceDocuments", doc.replacesId) : null,
  ]);
  return {
    ...summary,
    supplier: doc.supplier,
    recipient,
    lot: doc.lot,
    description: doc.description,
    amountExVat: doc.amountExVat,
    vatRatePct: doc.vatRatePct,
    vat: doc.vat,
    paymentReference: doc.paymentReference,
    paidAt: doc.paidAt,
    hammerPrice: doc.hammerPrice,
    ...(doc.netPayout !== undefined && { netPayout: doc.netPayout }),
    ...(doc.creditKind !== undefined && { creditKind: doc.creditKind }),
    ...(doc.reason !== undefined && { reason: doc.reason }),
    ...(replaces && { replaces: linkOf(replaces) }),
    creditNotes: creditNotes.map(linkOf),
  };
}
