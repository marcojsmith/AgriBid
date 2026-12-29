/**
 * The two parties of a tax invoice: the business (from the settings) and the
 * recipient (from their profile, ADR 0068).
 */

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { decryptPII } from "./encryption";
import type {
  InvoiceHoldReason,
  InvoiceRecipient,
  InvoiceSupplier,
} from "./invoiceValidators";
import { orIfEmpty } from "./text";

/** What the business still has to enter before anything is issued. */
export type SupplierField =
  "vatNumber" | "legalName" | "streetAddress" | "town" | "postalCode";

/**
 * A VAT number with spaces removed, or null unless it is 10 digits starting 4.
 *
 * @param value - As typed
 * @returns The digits, or null
 */
export function normaliseVatNumber(value: string | undefined): string | null {
  const digits = (value ?? "").replace(/\s+/g, "");
  return /^4\d{9}$/.test(digits) ? digits : null;
}

/**
 * One text setting, trimmed, or undefined when unset or blank.
 *
 * @param ctx - Query or mutation context
 * @param key - Setting key
 * @returns The text
 */
async function textSetting(
  ctx: QueryCtx,
  key: string
): Promise<string | undefined> {
  const row = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  const value = typeof row?.value === "string" ? row.value.trim() : "";
  return value === "" ? undefined : value;
}

/**
 * The business as it would be printed now. Invoicing is off while anything
 * required is missing.
 *
 * @param ctx - Query or mutation context
 * @returns The supplier (null when off) and the missing fields
 */
export async function readSupplier(
  ctx: QueryCtx
): Promise<{ supplier: InvoiceSupplier | null; missing: SupplierField[] }> {
  const [
    vatNo,
    legalName,
    streetAddress,
    town,
    postalCode,
    registrationNo,
    email,
    telephone,
  ] = await Promise.all(
    [
      "vatNo",
      "legalName",
      "streetAddress",
      "addressLocality",
      "postalCode",
      "registrationNo",
      "email",
      "telephone",
    ].map((key) => textSetting(ctx, `business.${key}`))
  );
  const vatNumber = normaliseVatNumber(vatNo);
  const missing: SupplierField[] = [];
  if (vatNumber === null) missing.push("vatNumber");
  if (!legalName) missing.push("legalName");
  if (!streetAddress) missing.push("streetAddress");
  if (!town) missing.push("town");
  if (!postalCode) missing.push("postalCode");
  if (
    vatNumber === null ||
    !legalName ||
    !streetAddress ||
    !town ||
    !postalCode
  ) {
    return { supplier: null, missing };
  }
  return {
    supplier: {
      legalName,
      streetAddress,
      town,
      postalCode,
      vatNumber,
      ...(registrationNo && { registrationNo }),
      ...(email && { email }),
      ...(telephone && { telephone }),
    },
    missing,
  };
}

/** A recipient's printable fields; "" where nothing is held. */
export interface RecipientDetails {
  name: string;
  streetAddress: string;
  town: string;
  postalCode: string;
  vatNumber: string;
}

/**
 * Decrypts a stored field and trims it.
 *
 * @param value - Stored value
 * @returns The text, or ""
 */
async function plain(value: string | undefined): Promise<string> {
  return (await decryptPII(value))?.trim() ?? "";
}

/**
 * What the profile itself holds, before the user's invoice overrides: company
 * name else full name, and the registration address.
 *
 * @param profile - The profile
 * @returns The details
 * @throws Error when a field cannot be decrypted
 */
export async function profileDetails(
  profile: Doc<"profiles">
): Promise<RecipientDetails> {
  const [fullName, streetAddress, town, postalCode] = await Promise.all([
    plain(profile.fullName),
    plain(profile.streetAddress),
    plain(profile.town),
    plain(profile.postalCode),
  ]);
  const company = profile.companyName?.trim() ?? "";
  return {
    name: company === "" ? fullName : company,
    streetAddress,
    town,
    postalCode,
    vatNumber: "",
  };
}

/**
 * What would be printed for a user: each invoice field they saved, else the
 * profile's value.
 *
 * @param profile - The profile
 * @returns The details
 * @throws Error when a field cannot be decrypted
 */
export async function invoiceDetails(
  profile: Doc<"profiles">
): Promise<RecipientDetails> {
  const base = await profileDetails(profile);
  const [name, streetAddress, town, postalCode, vatNumber] = await Promise.all([
    plain(profile.invoiceName),
    plain(profile.invoiceStreetAddress),
    plain(profile.invoiceTown),
    plain(profile.invoicePostalCode),
    plain(profile.invoiceVatNumber),
  ]);
  return {
    name: orIfEmpty(name, base.name),
    streetAddress: orIfEmpty(streetAddress, base.streetAddress),
    town: orIfEmpty(town, base.town),
    postalCode: orIfEmpty(postalCode, base.postalCode),
    vatNumber,
  };
}

/**
 * The recipient of a new document, or why one cannot be issued to them yet.
 *
 * @param ctx - Query or mutation context
 * @param userId - The buyer or seller
 * @returns The recipient, or the hold reason
 */
export async function readRecipient(
  ctx: QueryCtx,
  userId: string
): Promise<{ recipient: InvoiceRecipient } | { reason: InvoiceHoldReason }> {
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  // A user with no profile (an imported seller) has no address either.
  if (!profile) return { reason: "recipient_address_missing" };
  let details: RecipientDetails;
  try {
    details = await invoiceDetails(profile);
  } catch {
    return { reason: "details_unreadable" };
  }
  const { name, streetAddress, town, postalCode, vatNumber } = details;
  if (!name) return { reason: "recipient_name_missing" };
  if (!streetAddress || !town || !postalCode) {
    return { reason: "recipient_address_missing" };
  }
  if (profile.vatRegistered === true && !vatNumber) {
    return { reason: "recipient_vat_number_missing" };
  }
  return {
    recipient: {
      name,
      streetAddress,
      town,
      postalCode,
      ...(vatNumber && { vatNumber }),
    },
  };
}
