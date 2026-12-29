/**
 * Admin side of tax invoices (ADR 0068): numbering, the list and search, the
 * waiting list, credit notes and corrected invoices. Issued documents are
 * never edited.
 */

import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";

import { mutation, query, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { logAudit } from "../admin_utils";
import { requireAdmin } from "../lib/auth";
import { encryptPII } from "../lib/encryption";
import {
  invoiceDetails,
  readRecipient,
  readSupplier,
} from "../lib/invoiceParties";
import {
  DEFAULT_PREFIX,
  feeFor,
  getSequence,
  writeDocument,
} from "../lib/invoices";
import { issueInvoiceSafely } from "../lib/invoiceTrigger";
import {
  MAX_CREDIT_NOTES,
  recipientOf,
  relatedTo,
  summaryOf,
  viewOf,
} from "../lib/invoiceViews";
import {
  creditKindValidator,
  invoiceDocumentValidator,
  invoiceHoldReasonValidator,
  invoiceRoleValidator,
  invoiceSummaryValidator,
  type InvoiceSeries,
} from "../lib/invoiceValidators";
import { percentOfCents, rateUnits, toCents } from "../lib/money";
import { orIfEmpty } from "../lib/text";

/** Newest documents scanned by a name or part-number search. */
export const SEARCH_SCAN = 500;
/** Most search results returned. */
export const SEARCH_RESULTS = 50;
/** Waiting invoices attempted per `issueWaiting` call. */
const ISSUE_BATCH = 25;
const MAX_REASON_LENGTH = 500;
/** A prefix ends in "-" or "/", so two series can never produce one number. */
const PREFIX_PATTERN = /^[A-Z][A-Z0-9/-]{0,8}[-/]$/;
const MAX_NEXT_NUMBER = 999_999_999;

const numberingValidator = v.object({
  prefix: v.string(),
  next: v.number(),
  locked: v.boolean(),
});

const adminRowValidator = v.object({
  ...invoiceSummaryValidator.fields,
  recipientName: v.optional(v.string()),
});

const paginatedValidator = <T extends ReturnType<typeof v.object>>(item: T) =>
  v.object({
    page: v.array(item),
    isDone: v.boolean(),
    continueCursor: v.string(),
    pageStatus: v.optional(v.union(v.string(), v.null())),
    splitCursor: v.optional(v.union(v.string(), v.null())),
  });

/**
 * A series' current numbering.
 *
 * @param ctx - Query context
 * @param series - The series
 * @returns Prefix, next number and whether they are locked
 */
async function numberingOf(ctx: QueryCtx, series: InvoiceSeries) {
  const row = await getSequence(ctx, series);
  return {
    prefix: row?.prefix ?? DEFAULT_PREFIX[series],
    next: row?.next ?? 1,
    locked: row?.firstIssuedAt !== undefined,
  };
}

/** Admin: whether invoices are being issued, and the numbering. */
export const getInvoicingStatus = query({
  args: {},
  returns: v.object({
    enabled: v.boolean(),
    missing: v.array(
      v.union(
        v.literal("vatNumber"),
        v.literal("legalName"),
        v.literal("streetAddress"),
        v.literal("town"),
        v.literal("postalCode")
      )
    ),
    invoiceNumbering: numberingValidator,
    creditNoteNumbering: numberingValidator,
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const { supplier, missing } = await readSupplier(ctx);
    return {
      enabled: supplier !== null,
      missing,
      invoiceNumbering: await numberingOf(ctx, "invoice"),
      creditNoteNumbering: await numberingOf(ctx, "credit_note"),
    };
  },
});

/**
 * Admin: set prefixes and next numbers. A series locks with its first issued
 * document; sending its current values again is accepted.
 */
export const updateNumbering = mutation({
  args: {
    invoicePrefix: v.optional(v.string()),
    invoiceNext: v.optional(v.number()),
    creditPrefix: v.optional(v.string()),
    creditNext: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const inputs = [
      ["invoice", args.invoicePrefix, args.invoiceNext],
      ["credit_note", args.creditPrefix, args.creditNext],
    ] as const;
    const planned: Record<InvoiceSeries, string> = { ...DEFAULT_PREFIX };
    const writes: {
      series: InvoiceSeries;
      prefix: string;
      next: number;
      id: Id<"invoiceSequences"> | undefined;
    }[] = [];
    for (const [series, typedPrefix, typedNext] of inputs) {
      const row = await getSequence(ctx, series);
      const current = await numberingOf(ctx, series);
      const prefix = typedPrefix?.trim().toUpperCase() ?? current.prefix;
      const next = typedNext ?? current.next;
      planned[series] = prefix;
      if (prefix === current.prefix && next === current.next) continue;
      if (current.locked) {
        throw new ConvexError(
          "Numbering is locked once the first document has been issued."
        );
      }
      if (!PREFIX_PATTERN.test(prefix)) {
        throw new ConvexError(
          "A prefix is up to 10 capitals, digits, - or /, ending in - or /."
        );
      }
      if (!Number.isInteger(next) || next < 1 || next > MAX_NEXT_NUMBER) {
        throw new ConvexError("The next number must be a whole number from 1.");
      }
      writes.push({ series, prefix, next, id: row?._id });
    }
    if (planned.invoice === planned.credit_note) {
      throw new ConvexError(
        "Invoices and credit notes need different prefixes."
      );
    }
    for (const { id, series, prefix, next } of writes) {
      if (id) await ctx.db.patch("invoiceSequences", id, { prefix, next });
      else await ctx.db.insert("invoiceSequences", { series, prefix, next });
    }
    if (writes.length > 0) {
      await logAudit(ctx, {
        action: "UPDATE_SETTING",
        targetId: "invoice-numbering",
        targetType: "setting",
        details: writes
          .map((w) => `${w.series}: ${w.prefix} from ${String(w.next)}`)
          .join(", "),
      });
    }
    return null;
  },
});

/**
 * An admin list row.
 *
 * @param ctx - Query context
 * @param doc - The document
 * @returns The summary with the recipient's name, left out if unreadable
 */
async function adminRow(ctx: QueryCtx, doc: Doc<"invoiceDocuments">) {
  const [summary, recipient] = await Promise.all([
    summaryOf(ctx, doc),
    recipientOf(doc).catch(() => null),
  ]);
  return { ...summary, ...(recipient && { recipientName: recipient.name }) };
}

/** Admin: every document, newest first. */
export const listDocuments = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginatedValidator(adminRowValidator),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const result = await ctx.db
      .query("invoiceDocuments")
      .order("desc")
      .paginate(args.paginationOpts);
    return {
      ...result,
      page: await Promise.all(result.page.map((d) => adminRow(ctx, d))),
    };
  },
});

/**
 * Admin: search by document number, payment reference or recipient name. An
 * exact number or reference finds any document; anything else matches part of
 * the text among the newest {@link SEARCH_SCAN}. At most
 * {@link SEARCH_RESULTS} results.
 */
export const searchDocuments = query({
  args: { term: v.string() },
  returns: v.object({
    rows: v.array(adminRowValidator),
    /** How many of the newest documents a partial search covers. */
    scanned: v.number(),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const term = args.term.trim();
    if (term === "") return { rows: [], scanned: SEARCH_SCAN };
    const upper = term.toUpperCase();
    const [byNumber, byReference] = await Promise.all([
      ctx.db
        .query("invoiceDocuments")
        .withIndex("by_number", (q) => q.eq("number", upper))
        .take(SEARCH_RESULTS),
      ctx.db
        .query("invoiceDocuments")
        .withIndex("by_paymentReference", (q) =>
          q.eq("paymentReference", upper)
        )
        .order("desc")
        .take(SEARCH_RESULTS),
    ]);
    const found = [...byNumber, ...byReference];
    if (found.length === 0) {
      const lower = term.toLowerCase();
      const newest = await ctx.db
        .query("invoiceDocuments")
        .order("desc")
        .take(SEARCH_SCAN);
      const matches: Doc<"invoiceDocuments">[] = [];
      for (const doc of newest) {
        const name =
          (await recipientOf(doc).catch(() => null))?.name.toLowerCase() ?? "";
        if (
          name.includes(lower) ||
          doc.number.toLowerCase().includes(lower) ||
          doc.paymentReference.toLowerCase().includes(lower)
        ) {
          matches.push(doc);
          if (matches.length === SEARCH_RESULTS) break;
        }
      }
      found.push(...matches);
    }
    const unique = [...new Map(found.map((d) => [d._id, d])).values()];
    return {
      rows: await Promise.all(unique.map((d) => adminRow(ctx, d))),
      scanned: SEARCH_SCAN,
    };
  },
});

/**
 * What of an invoice has not been credited.
 *
 * @param invoice - The invoice
 * @param creditNotes - Its credit notes
 * @returns The value and VAT left, in cents
 */
function remaining(
  invoice: Doc<"invoiceDocuments">,
  creditNotes: Doc<"invoiceDocuments">[]
) {
  return {
    exVat:
      toCents(invoice.amountExVat) -
      creditNotes.reduce((sum, n) => sum + toCents(n.amountExVat), 0),
    vat:
      toCents(invoice.vat) -
      creditNotes.reduce((sum, n) => sum + toCents(n.vat), 0),
  };
}

/** Admin: any document, with what can still be done to it. */
export const getDocument = query({
  args: { documentId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      ...invoiceDocumentValidator.fields,
      canCredit: v.boolean(),
      canCorrect: v.boolean(),
      /** Most that a further credit note can take off, excluding VAT. */
      remainingExVat: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const id = ctx.db.normalizeId("invoiceDocuments", args.documentId);
    const doc = id && (await ctx.db.get("invoiceDocuments", id));
    if (!doc) return null;
    const { creditNotes, replacedBy } = await relatedTo(ctx, doc);
    const open = doc.series === "invoice" && !replacedBy;
    const left = open ? Math.max(0, remaining(doc, creditNotes).exVat) : 0;
    return {
      ...(await viewOf(ctx, doc)),
      canCredit: left > 0 && creditNotes.length < MAX_CREDIT_NOTES,
      canCorrect: open && creditNotes.length === 0,
      remainingExVat: left / 100,
    };
  },
});

/** Admin: invoices waiting to be issued, the soonest due first. */
export const listWaiting = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginatedValidator(
    v.object({
      waitingId: v.id("invoiceWaiting"),
      role: invoiceRoleValidator,
      reason: invoiceHoldReasonValidator,
      lotId: v.id("lots"),
      lotTitle: v.string(),
      lotNumber: v.optional(v.number()),
      recipientName: v.optional(v.string()),
      /** Including VAT. */
      total: v.optional(v.number()),
      paidAt: v.number(),
      dueAt: v.number(),
    })
  ),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const result = await ctx.db
      .query("invoiceWaiting")
      .withIndex("by_dueAt")
      .paginate(args.paginationOpts);
    const page = await Promise.all(
      result.page.map(async (row) => {
        const [lot, payment, profile] = await Promise.all([
          ctx.db.get("lots", row.lotId),
          ctx.db.get("lotPayments", row.paymentId),
          ctx.db
            .query("profiles")
            .withIndex("by_userId", (q) => q.eq("userId", row.recipientId))
            .unique(),
        ]);
        const fee = payment ? await feeFor(ctx, payment, row.role) : null;
        const resolved = profile ? await invoiceDetails(profile) : null;
        const recipientName = orIfEmpty(
          resolved?.details.name,
          profile?.name ?? ""
        );
        return {
          waitingId: row._id,
          role: row.role,
          reason: row.reason,
          lotId: row.lotId,
          lotTitle: lot?.title ?? "Unknown lot",
          ...(lot?.lotNumber !== undefined && { lotNumber: lot.lotNumber }),
          ...(recipientName !== "" && { recipientName }),
          ...(fee !== null && typeof fee === "object" && { total: fee.total }),
          paidAt: row.confirmedAt,
          dueAt: row.dueAt,
        };
      })
    );
    return { ...result, page };
  },
});

/**
 * Admin: issue every waiting invoice that is now complete, a batch at a time.
 * Pass back `cursor` until `done`.
 */
export const issueWaiting = mutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({
    issued: v.number(),
    stillWaiting: v.number(),
    cursor: v.string(),
    done: v.boolean(),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const batch = await ctx.db
      .query("invoiceWaiting")
      .withIndex("by_dueAt")
      .paginate({ cursor: args.cursor ?? null, numItems: ISSUE_BATCH });
    let issued = 0;
    let stillWaiting = 0;
    for (const row of batch.page) {
      const outcome = await issueInvoiceSafely(ctx, row.paymentId, row.role);
      if (outcome === "issued") issued += 1;
      else if (outcome === "held") stillWaiting += 1;
    }
    return {
      issued,
      stillWaiting,
      cursor: batch.continueCursor,
      done: batch.isDone,
    };
  },
});

/**
 * An invoice an admin may act on.
 *
 * @param ctx - Query context
 * @param documentId - The invoice
 * @returns It and its credit notes
 * @throws ConvexError when unknown, a credit note or replaced
 */
async function openInvoice(ctx: QueryCtx, documentId: Id<"invoiceDocuments">) {
  const invoice = await ctx.db.get("invoiceDocuments", documentId);
  if (invoice?.series !== "invoice") {
    throw new ConvexError("Invoice not found.");
  }
  const { creditNotes, replacedBy } = await relatedTo(ctx, invoice);
  if (replacedBy) {
    throw new ConvexError(`This invoice was replaced by ${replacedBy.number}.`);
  }
  return { invoice, creditNotes };
}

/**
 * The fields of a document that a related document repeats.
 *
 * @param doc - The invoice
 * @returns The copy
 */
function copyOf(doc: Doc<"invoiceDocuments">) {
  return {
    role: doc.role,
    recipientId: doc.recipientId,
    paymentId: doc.paymentId,
    lotId: doc.lotId,
    lot: doc.lot,
    vatRatePct: doc.vatRatePct,
    paymentReference: doc.paymentReference,
    paidAt: doc.paidAt,
    hammerPrice: doc.hammerPrice,
  };
}

/**
 * Admin: a credit note for a wrong amount (value taken off, excluding VAT) or
 * a cancelled sale (everything left). It changes no payment, payout or ledger.
 */
export const issueCreditNote = mutation({
  args: {
    documentId: v.id("invoiceDocuments"),
    kind: creditKindValidator,
    amountExVat: v.optional(v.number()),
    reason: v.string(),
  },
  returns: v.object({
    documentId: v.id("invoiceDocuments"),
    number: v.string(),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const reason = args.reason.trim();
    if (reason === "") throw new ConvexError("Give a reason.");
    if (reason.length > MAX_REASON_LENGTH) {
      throw new ConvexError(
        `The reason can be at most ${String(MAX_REASON_LENGTH)} characters.`
      );
    }
    const { invoice, creditNotes } = await openInvoice(ctx, args.documentId);
    const left = remaining(invoice, creditNotes);
    if (left.exVat <= 0 || creditNotes.length >= MAX_CREDIT_NOTES) {
      throw new ConvexError("This invoice is already fully credited.");
    }

    let exVat = left.exVat;
    let vat = Math.max(0, left.vat);
    if (args.kind === "amount") {
      const typed = args.amountExVat ?? 0;
      exVat = toCents(typed);
      if (!(typed > 0) || Math.abs(exVat / 100 - typed) > 1e-9) {
        throw new ConvexError("Enter an amount above zero, to the cent.");
      }
      if (exVat > left.exVat) {
        throw new ConvexError("That is more than is left on the invoice.");
      }
      // The last credit takes exactly what is left, so VAT never overshoots.
      if (exVat < left.exVat) {
        vat = Math.min(
          vat,
          percentOfCents(exVat, rateUnits(invoice.vatRatePct, "percent"))
        );
      }
    }

    return await writeDocument(
      ctx,
      {
        ...copyOf(invoice),
        series: "credit_note",
        supplier: invoice.supplier,
        recipient: invoice.recipient,
        description: `${
          args.kind === "amount" ? "Amount reduced" : "Sale cancelled"
        }: ${invoice.description}`,
        amountExVat: exVat / 100,
        vat: vat / 100,
        total: (exVat + vat) / 100,
        creditsId: invoice._id,
        creditKind: args.kind,
        reason,
      },
      "CREDIT_NOTE_ISSUED"
    );
  },
});

/**
 * Admin: a new invoice for a wrong name, address or VAT number. Today's party
 * details, identical lines and amounts; the original is then "replaced".
 */
export const issueCorrectedInvoice = mutation({
  args: { documentId: v.id("invoiceDocuments") },
  returns: v.object({
    documentId: v.id("invoiceDocuments"),
    number: v.string(),
  }),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { invoice, creditNotes } = await openInvoice(ctx, args.documentId);
    if (creditNotes.length > 0) {
      throw new ConvexError("A credited invoice cannot be replaced.");
    }
    const { supplier } = await readSupplier(ctx);
    if (!supplier) {
      throw new ConvexError("Invoicing is off. Complete the business details.");
    }
    const party = await readRecipient(ctx, invoice.recipientId);
    if ("reason" in party) {
      throw new ConvexError("The recipient's invoice details are incomplete.");
    }
    const before = await recipientOf(invoice);
    const printed = [
      ["legalName", "streetAddress", "town", "postalCode", "vatNumber"].map(
        (key) => [
          invoice.supplier[key as keyof typeof supplier],
          supplier[key as keyof typeof supplier],
        ]
      ),
      (
        ["name", "streetAddress", "town", "postalCode", "vatNumber"] as const
      ).map((key) => [before[key], party.recipient[key]]),
    ].flat();
    if (printed.every(([was, is]) => was === is)) {
      throw new ConvexError("No name, address or VAT number has changed.");
    }
    const recipient = await encryptPII(JSON.stringify(party.recipient));
    if (recipient === undefined) {
      throw new ConvexError("Couldn't store the recipient.");
    }
    return await writeDocument(
      ctx,
      {
        ...copyOf(invoice),
        series: "invoice",
        supplier,
        recipient,
        description: invoice.description,
        amountExVat: invoice.amountExVat,
        vat: invoice.vat,
        total: invoice.total,
        ...(invoice.netPayout !== undefined && {
          netPayout: invoice.netPayout,
        }),
        replacesId: invoice._id,
      },
      "INVOICE_CORRECTED"
    );
  },
});
