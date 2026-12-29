/**
 * The signed-in user's own tax invoices and invoice details (ADR 0068). A user
 * reads only documents addressed to them.
 */

import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { logAudit } from "./admin_utils";
import { MAX_PROFILE_FIELD_LENGTH } from "./constants";
import { getAuthWithProfile, requireProfile } from "./lib/auth";
import { encryptPII } from "./lib/encryption";
import {
  invoiceDetails,
  normaliseVatNumber,
  profileDetails,
  type RecipientDetails,
} from "./lib/invoiceParties";
import { processInvoiceFor } from "./lib/invoices";
import {
  issueInvoicesForPayment,
  issueInvoiceSafely,
} from "./lib/invoiceTrigger";
import { summaryOf, viewOf } from "./lib/invoiceViews";
import {
  invoiceDocumentValidator,
  invoiceHoldReasonValidator,
  invoiceRoleValidator,
  invoiceSummaryValidator,
} from "./lib/invoiceValidators";
import { limitCaller } from "./lib/rateLimit";
import { cleanRequired, isValidPostalCode } from "./lib/registration";
import { sellerIdsOf } from "./myListings";

/** Documents of one lot read for its recipient: an invoice and its credits. */
const LOT_DOCUMENTS_READ = 100;

/** A user's own waiting invoices issued per save. */
const OWN_WAITING_BATCH = 25;

/** Issues or queues one invoice; see `lib/invoiceTrigger`. */
export const processInvoice = internalMutation({
  args: { paymentId: v.id("lotPayments"), role: invoiceRoleValidator },
  returns: v.union(
    v.literal("issued"),
    v.literal("exists"),
    v.literal("held"),
    v.literal("none")
  ),
  handler: async (ctx, args) =>
    await processInvoiceFor(ctx, args.paymentId, args.role),
});

/**
 * Both invoices of a payment confirmed during a sale mutation, scheduled by it
 * so that settlement's reads stay within the limit.
 */
export const issueForPayment = internalMutation({
  args: { paymentId: v.id("lotPayments") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await issueInvoicesForPayment(ctx, args.paymentId);
    return null;
  },
});

/**
 * The caller's documents for one lot (as buyer or as seller), and whether one
 * is still waiting. Null when signed out. Lots with neither give an empty list
 * and no waiting: demo sales, zero fees and sales confirmed before invoicing.
 */
export const getMyLotDocuments = query({
  args: { lotId: v.id("lots") },
  returns: v.union(
    v.null(),
    v.object({
      documents: v.array(invoiceSummaryValidator),
      waiting: v.union(
        v.null(),
        v.object({ reason: invoiceHoldReasonValidator, dueAt: v.number() })
      ),
    })
  ),
  handler: async (ctx, args) => {
    const ids = await sellerIdsOf(ctx);
    if (!ids) return null;
    const documents: Doc<"invoiceDocuments">[] = [];
    let waiting: Doc<"invoiceWaiting"> | null = null;
    for (const id of new Set(ids)) {
      documents.push(
        ...(await ctx.db
          .query("invoiceDocuments")
          .withIndex("by_lotId_and_recipientId", (q) =>
            q.eq("lotId", args.lotId).eq("recipientId", id)
          )
          .take(LOT_DOCUMENTS_READ))
      );
      waiting ??= await ctx.db
        .query("invoiceWaiting")
        .withIndex("by_recipientId_and_lotId", (q) =>
          q.eq("recipientId", id).eq("lotId", args.lotId)
        )
        .first();
    }
    return {
      documents: await Promise.all(documents.map((d) => summaryOf(ctx, d))),
      waiting: waiting && { reason: waiting.reason, dueAt: waiting.dueAt },
    };
  },
});

/**
 * One of the caller's documents. Null, without saying why, when signed out,
 * unknown or addressed to someone else.
 */
export const getMyDocument = query({
  args: { documentId: v.string() },
  returns: v.union(v.null(), invoiceDocumentValidator),
  handler: async (ctx, args) => {
    const ids = await sellerIdsOf(ctx);
    const id = ctx.db.normalizeId("invoiceDocuments", args.documentId);
    if (!ids || !id) return null;
    const doc = await ctx.db.get("invoiceDocuments", id);
    if (!doc || !ids.includes(doc.recipientId)) return null;
    return await viewOf(ctx, doc);
  },
});

const DETAIL_FIELDS = [
  "name",
  "streetAddress",
  "town",
  "postalCode",
  "vatNumber",
] as const;

/** The form's values, prefilled from the profile. */
export const getMyInvoiceDetails = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      streetAddress: v.string(),
      town: v.string(),
      postalCode: v.string(),
      vatNumber: v.string(),
      /** Marked VAT registered, so the VAT number is required to invoice. */
      vatRegistered: v.boolean(),
      missing: v.array(
        v.union(
          v.literal("name"),
          v.literal("streetAddress"),
          v.literal("town"),
          v.literal("postalCode"),
          v.literal("vatNumber")
        )
      ),
    })
  ),
  handler: async (ctx) => {
    const profile = (await getAuthWithProfile(ctx))?.profile;
    if (!profile) return null;
    const { details, unreadable } = await invoiceDetails(profile);
    const vatRegistered = profile.vatRegistered === true;
    return {
      ...details,
      vatRegistered,
      missing: DETAIL_FIELDS.filter(
        (field) =>
          unreadable.includes(field) ||
          (details[field] === "" && (field !== "vatNumber" || vatRegistered))
      ),
    };
  },
});

/**
 * The stored invoice field for each value: encrypted when it differs from what
 * the profile gives, else unset so later profile edits still apply.
 *
 * @param profile - The caller's profile
 * @param values - The validated form
 * @returns The profile patch
 */
async function detailsPatch(
  profile: Doc<"profiles">,
  values: RecipientDetails
): Promise<Partial<Doc<"profiles">>> {
  // An unreadable profile value (null) never matches, so ours is stored.
  const base = await profileDetails(profile);
  const stored = async (field: keyof RecipientDetails) =>
    values[field] === base[field] ? undefined : await encryptPII(values[field]);
  const [name, streetAddress, town, postalCode, vatNumber] = await Promise.all(
    DETAIL_FIELDS.map(stored)
  );
  return {
    invoiceName: name,
    invoiceStreetAddress: streetAddress,
    invoiceTown: town,
    invoicePostalCode: postalCode,
    invoiceVatNumber: vatNumber,
  };
}

/**
 * Issues one batch of a user's waiting invoices that are now complete, and
 * schedules the next batch, so rows that stay held never block later ones.
 *
 * @param ctx - Mutation context
 * @param userId - Whose invoices
 * @param cursor - Where the last batch ended
 * @returns How many this batch issued
 */
async function issueOwnWaiting(
  ctx: MutationCtx,
  userId: string,
  cursor: string | null
): Promise<number> {
  const batch = await ctx.db
    .query("invoiceWaiting")
    .withIndex("by_recipientId_and_lotId", (q) => q.eq("recipientId", userId))
    .paginate({ cursor, numItems: OWN_WAITING_BATCH });
  let issued = 0;
  for (const row of batch.page) {
    const outcome = await issueInvoiceSafely(ctx, row.paymentId, row.role);
    if (outcome === "issued") issued += 1;
  }
  if (!batch.isDone) {
    await ctx.scheduler.runAfter(0, internal.invoices.continueOwnWaiting, {
      userId,
      cursor: batch.continueCursor,
    });
  }
  return issued;
}

/** The later batches of a save's waiting invoices. */
export const continueOwnWaiting = internalMutation({
  args: { userId: v.string(), cursor: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await issueOwnWaiting(ctx, args.userId, args.cursor);
    return null;
  },
});

/**
 * Saves what is printed on the caller's own tax invoices. Invoice fields only:
 * KYC details and the public seller name are never changed. Issued documents
 * keep their snapshot; the caller's waiting ones are issued if now complete.
 */
export const saveMyInvoiceDetails = mutation({
  args: {
    name: v.string(),
    streetAddress: v.string(),
    town: v.string(),
    postalCode: v.string(),
    vatNumber: v.optional(v.string()),
  },
  returns: v.object({ issued: v.number() }),
  handler: async (ctx, args) => {
    await limitCaller(ctx, "profile_edit");
    const { profile, userId } = await requireProfile(ctx);
    const clean = (label: string, value: string) =>
      cleanRequired(label, value, MAX_PROFILE_FIELD_LENGTH);
    const postalCode = clean("Postal code", args.postalCode);
    if (!isValidPostalCode(postalCode)) {
      throw new ConvexError("Enter a valid postal code.");
    }
    const typedVat = args.vatNumber?.trim() ?? "";
    const vatNumber = typedVat === "" ? "" : normaliseVatNumber(typedVat);
    if (vatNumber === null) {
      throw new ConvexError("A VAT number is 10 digits and starts with 4.");
    }
    const values: RecipientDetails = {
      name: clean("Registered name", args.name),
      streetAddress: clean("Street address", args.streetAddress),
      town: clean("Town", args.town),
      postalCode,
      vatNumber,
    };
    // Unreadable old values count as changed.
    const { details: before, unreadable } = await invoiceDetails(profile);
    const changed = DETAIL_FIELDS.some(
      (field) => unreadable.includes(field) || before[field] !== values[field]
    );
    const patch = await detailsPatch(profile, values);
    await ctx.db.patch("profiles", profile._id, {
      ...patch,
      updatedAt: Date.now(),
    });
    if (changed) {
      await logAudit(ctx, {
        action: "INVOICE_DETAILS_CHANGED",
        targetId: userId,
        targetType: "user",
      });
    }
    // Counts the first batch; any more are issued just after.
    return { issued: await issueOwnWaiting(ctx, userId, null) };
  },
});
